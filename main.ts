import { App, Notice, Plugin, PluginSettingTab, Setting, requestUrl, TFile, normalizePath } from "obsidian";
import moment from "moment";

/**
 * Configuration settings for the Jira Kanban Plugin
 */
interface JiraPluginSettings {
	jiraApiUrl: string;      // Full Jira API endpoint with JQL query
	email: string;           // Jira account email
	apiToken: string;        // Jira API token
	syncIntervalHours: number; // How often to sync (0 = manual only)
	kanbanFileName: string;  // Name of the kanban markdown file
	noteBasePath: string;    // Where to create individual task notes
}

/**
 * Default plugin settings
 */
const DEFAULT_SETTINGS: JiraPluginSettings = {
	jiraApiUrl: "",
	email: "",
	apiToken: "",
	syncIntervalHours: 12,
	kanbanFileName: "Daily Task Kanban.md",
	noteBasePath: 'Rtcamp Client Projects/IE/Task Notes'
};

const STATUS_MAPPING: { [key: string]: string[] } = {
	"to do": ["to do"],
	"dev in progress": ["in progress"],
	"qa-feedback": ["in progress"],
	"dev done": ["dev done( in qa )"],
	"ready to qa": ["dev done( in qa )"],
	"pat": ["waiting for review"],
	"ready to live": ["waiting for review"],
	"done": ["added to live"]
};

/**
 * Main plugin class that syncs Jira issues to an Obsidian Kanban board
 */
export default class JiraKanbanPlugin extends Plugin {
	settings!: JiraPluginSettings;
	private syncIntervalId: number | null = null;

	/**
	 * Plugin initialization
	 */
	async onload() {
		await this.loadSettings();
		this.addSettingTab(new JiraKanbanSettingTab(this.app, this));
		this.addSyncCommand();
		
		// Initial sync and schedule periodic updates
		await this.syncJiraToKanban();
		this.schedulePeriodicSync();
	}

	/**
	 * Plugin cleanup
	 */
	onunload() {
		this.clearSyncInterval();
	}

	/**
	 * Add manual sync command to command palette
	 */
	private addSyncCommand() {
		this.addCommand({
			id: "sync-jira-kanban",
			name: "Sync Jira → Kanban now",
			callback: async () => {
				new Notice("Syncing Jira tasks...");
				await this.syncJiraToKanban();
				new Notice("Sync complete!");
			}
		});
	}

	/**
	 * Set up periodic syncing based on user settings
	 */
	private schedulePeriodicSync() {
		this.clearSyncInterval();
		
		if (this.settings.syncIntervalHours > 0) {
			const intervalMs = this.settings.syncIntervalHours * 60 * 60 * 1000;
			this.syncIntervalId = window.setInterval(async () => {
				await this.syncJiraToKanban();
			}, intervalMs);
		}
	}

	/**
	 * Clear the periodic sync interval
	 */
	private clearSyncInterval() {
		if (this.syncIntervalId) {
			window.clearInterval(this.syncIntervalId);
			this.syncIntervalId = null;
		}
	}

	/**
	 * Main sync function - fetches Jira issues and updates kanban board
	 */
	async syncJiraToKanban() {
		try {
			// Validate settings
			if (!this.validateSettings()) {
				new Notice("Jira settings incomplete — cannot sync.");
				return;
			}

			// Fetch issues from Jira
			const issues = await this.fetchJiraIssues();
			console.log("Fetched Jira issues:", issues);
			if (!issues.length) {
				new Notice("No Jira issues found.");
				return;
			}

			// Update kanban board
			await this.updateKanbanBoard(issues);
			new Notice("Jira Kanban sync complete ✅");

		} catch (error) {
			console.error("Jira sync error 1:", error);
			new Notice("Error syncing Jira tasks — see console for details.");
		}
	}

	/**
	 * Check if required settings are configured
	 */
	private validateSettings(): boolean {
		return !!(this.settings.jiraApiUrl && this.settings.email && this.settings.apiToken);
	}

	/**
	 * Fetch issues from Jira API
	 */
	private async fetchJiraIssues(): Promise<any[]> {
		const auth = btoa(`${this.settings.email}:${this.settings.apiToken}`);
		
		const response = await requestUrl({
			url: this.settings.jiraApiUrl,
			method: "GET",
			headers: {
				"Authorization": `Basic ${auth}`,
				"Accept": "application/json"
			}
		});

		return response.json.issues || [];
	}

	/**
	 * Clean up duplicate cards across all sections before sync
	 */
	private cleanupDuplicates(sections: any[]) {
		const seenKeys = new Set<string>();
		const keysToRemove: string[] = [];
		
		// First pass: identify all duplicate keys
		for (const section of sections) {
			const lines = section.body.split('\n');
			for (const line of lines) {
				if (line.match(/^- \[[ xX]\]/)) {
					// Extract key from various possible formats
					const keyMatch = line.match(/Ticket ([A-Z]+-\d+)/) || 
									line.match(/\[([A-Z]+-\d+)\]/) ||
									line.match(/([A-Z]+-\d+)/);
					
					if (keyMatch) {
						const key = keyMatch[1];
						if (seenKeys.has(key)) {
							keysToRemove.push(key);
						} else {
							seenKeys.add(key);
						}
					}
				}
			}
		}

		console.log("Identified duplicate keys for removal:", keysToRemove);
		console.log("seenKeys:", Array.from(seenKeys));
		
		
		// Second pass: remove all instances of duplicate keys
		for (const key of keysToRemove) {
			console.log(`Cleaning up all instances of duplicate key: ${key}`);
			this.removeExistingCard(sections, key);
		}
	}

	/**
	 * Maps individual Kanban cards from a section's body to their JIRA ticket ID.
	 *
	 * @param {object} sectionObject The section object containing the 'body' string.
	 * @returns {Map<string, string>} A map of JIRA ticket IDs to their full card markdown.
	 */
	public mapCardsFromSection(sectionObject:{name:string, body:string}): Map<string, Array<string>> {
		const cardMap = new Map();

		// Regex to split the body into individual card strings.
		// It looks for a line starting with a newline and a hyphen, followed by a space.
		// The g flag is for global matching, and the s flag is for matching newlines.
		const cards = sectionObject.body.split(/\n- /).slice(1);
		
		// Regex to extract the JIRA ticket ID from a card string.
		const ticketIdRegex = /\[Ticket (.*?)]/s;
		
		for (const cardContent of cards) {
			const match = cardContent.match(ticketIdRegex);

			if (match && match[1]) {
				const ticketId = match[1].trim();
				cardMap.set(ticketId, [ sectionObject.name ,`- ${cardContent.trim()}\n`]);
			}
		}
		
		return cardMap;
	}

	/**
	 * Update the kanban board with Jira issues (with cleanup)
	 */
	private async updateKanbanBoard(issues: any[]) {
		const kanbanFile = await this.getKanbanFile();
		if (!kanbanFile) return;

		
		let content = await this.app.vault.read(kanbanFile);

		const regex = /Ticket (IE2025-\d+)/g;
		const tickets: string[] = [];

		let match;
		// Making an array of all the tickets currently present in my kanban board.
		while ((match = regex.exec(content)) !== null) {
			tickets.push(match[1]);
		}

		const sections = this.parseKanbanSections(content);

		if (sections.length === 0) {
			new Notice("No `##` headings found in Kanban file — please ensure headings exist.");
			return;
		}

		console.log("Found kanban sections:", sections);
		// console.log("Found kanban sections:", sections.map(s => s.name));

		// Iterate over seactions and map ticket numbers to cards
		let sectionCardMaps: Map<string, Array<string>> = new Map();
		for (const section of sections) {
			if ( 'Archive' === section.name ){
				continue; // Skip the Archive section
			}
			const cardMap = this.mapCardsFromSection(section);
			sectionCardMaps = new Map([...sectionCardMaps, ...cardMap]);
		}

		console.log("Mapped existing cards:", Array.from(sectionCardMaps.entries()));
		

		// Clean up any existing duplicates first
		// this.cleanupDuplicates(sections);

		try{
			// Process each Jira issue
			for (const issue of issues) {
				if( issue.fields.hasOwnProperty('parent') ){
					continue; // Skip sub-tasks
				}

				await this.processIssue(issue, sections, sectionCardMaps);
			}
		} catch (error) {
			console.error("Error processing issues 2:", error);
			new Notice("Error processing Jira issues — see console for details.");
			return;
		}

		// Rebuild and save the kanban file
		// const updatedContent = this.rebuildKanbanContent(content, sections);
		// await this.app.vault.modify(kanbanFile, updatedContent);
		const updatedContent = this.rebuildKanbanContentModified( sections);
		await this.app.vault.modify(kanbanFile, updatedContent);
		
		// console.log(`Updated kanban board with ${processedKeys.size} issues`);
	}

	/**
	 * Reconstructs the full Kanban markdown content from an array of section objects.
	 *
	 * @param {Array<{name: string, start: number, end: number, body: string}>} sections
	 * @returns {string} The complete markdown string for the Kanban board.
	 */
	public rebuildKanbanContentModified(sections: Array<{name: string, start: number, end: number, body: string}>): string {
		let fullContent = '---\n\nkanban-plugin: board\n\n---\n\n';
		
		for (const section of sections) {
			// Append the body of each section.
			fullContent += section.body;
		}

		// Append the settings block only once at the end.
		fullContent += '\n\n%% kanban:settings\n';
		fullContent += '```\n';
		fullContent += '{"kanban-plugin":"board","new-note-folder":"Notes","show-checkboxes":false,"hide-tags-display":true,"list-collapse":[false,false,false,false,false,false,false,false],"lane-width":300,"tag-colors":[],"move-tags":true,"tag-action":"kanban"}\n';
		fullContent += '```\n';
		fullContent += '%%\n';

		return fullContent;
	}

	/**
	 * Get the kanban file reference
	 */
	private async getKanbanFile(): Promise<TFile | null> {
		const filePath = normalizePath(this.settings.kanbanFileName);
		const file = this.app.vault.getAbstractFileByPath(filePath);
		
		if (!(file instanceof TFile)) {
			new Notice(`Kanban file "${filePath}" not found.`);
			return null;
		}
		
		return file;
	}

	/**
	 * Check if a card with the given key already exists in any section
	 */
	private cardExists(sections: any[], key: string): boolean {
		for (const section of sections) {
			const lines = section.body.split('\n');
			for (const line of lines) {
				if (line.match(/^- \[[ xX]\]/) && (
					line.includes(`[${key}]`) || 
					line.includes(`Ticket ${key}`) ||
					line.includes(key)
				)) {
					return true;
				}
			}
		}
		return false;
	}

	/**
	 * Parse kanban sections from markdown content
	 */
	private parseKanbanSections(content: string) {
		const headingRegex = /^##\s*(.+)$/gm;
		const sections: Array<{name: string, start: number, end: number, body: string}> = [];
		const headingMatches: Array<{name: string, index: number}> = [];

		// Find all headings
		let match;
		while ((match = headingRegex.exec(content)) !== null) {
			headingMatches.push({
				name: match[1].trim(),
				index: match.index
			});
		}

		// Create sections with boundaries
		for (let i = 0; i < headingMatches.length; i++) {
			const start = headingMatches[i].index;
			const end = i + 1 < headingMatches.length ? headingMatches[i + 1].index : content.length;
			const body = content.slice(start, end);
			
			sections.push({
				name: headingMatches[i].name,
				start,
				end,
				body
			});
		}

		return sections;
	}

	/**
	 * Process a single Jira issue and update kanban sections (improved version)
	 */
	private async processIssue(issue: any, sections: any[], existingCardMap: Map<string, string[]>) {
		const key = issue.key;
		const summary = issue.fields.summary || key;
		const status = issue.fields.status?.name || "To Do";

		// Declare the card variable here to ensure it is always accessible.
		let card: string;

		// if issue already exist in kanban, skip processing
		if (existingCardMap.has(key)) {
			// check existing section
			const [existingSectionName, existingCard] = existingCardMap.get(key)!;

			if (STATUS_MAPPING[status.toLowerCase().trim()].includes(existingSectionName.toLowerCase().trim())) {
				// if same as issue section do nothing
				console.log(`Issue ${key} already exists in correct section "${existingSectionName}", skipping.`);
				return;
			} else {
				// remove from current section.
				let targetSection = sections.find(s => s.name === existingSectionName);
				targetSection.body = targetSection.body.replace(existingCard, ''); // fixed existingCard[1] to existingCard
				card = existingCard;
			}
		} else {
			// Create kanban card markdown
			card = this.createKanbanCard(issue, summary);

			// Create individual task note
			await this.createTaskNote(issue, summary, status);
		}

		// put the card in correct section.
		const newIssueSectionName = STATUS_MAPPING[status.toLowerCase().trim()][0];
		const newIssueSection = sections.find(s => s.name.toLowerCase() === newIssueSectionName.toLowerCase());

		if (!newIssueSection) {
			console.error(`Section "${newIssueSectionName}" not found. Skipping issue ${key}.`);
			return;
		}
		
		// Check if the section already ends with newlines before appending.
		if (newIssueSection.body.endsWith('\n\n')) {
			newIssueSection.body = newIssueSection.body.slice(0, -2);
		}
		newIssueSection.body += card;
		newIssueSection.body += `\n\n`;
	}

	/**
	 * Create or update individual task note
	 */
	private async createTaskNote(issue: any, summary: string, status: string) {
		const safeFileName = this.createSafeFileName(summary);
		const notePathRel = `${this.settings.noteBasePath}/${safeFileName}`;
		
		// Skip if note already exists
		const existingNote = this.app.vault.getAbstractFileByPath(normalizePath(notePathRel));
		if (existingNote) return;

		// Create note content from template
		const noteContent = this.createNoteTemplate(issue, summary, status, safeFileName);
		await this.app.vault.create(normalizePath(notePathRel), noteContent);
	}

	/**
	 * Create a safe filename from issue summary
	 */
	private createSafeFileName(summary: string): string {
		return summary.replace(/[\\/:*?"<>|]/g, ' ').trim() + '.md';
	}

	/**
	 * Create note template content
	 */
	private createNoteTemplate(issue: any, summary: string, status: string, fileName: string): string {
		const now = moment().format("YYYY-MM-DD HH:mm");
		const sprintName = this.extractSprintName(issue);
		const key = issue.key;

		return `---
title: ${fileName.replace(/\.md$/, "")}
created: ${now}
status: ${status}
priority: Medium
sprint: ${sprintName}
---

Jira Ticket: [${key}](https://indianexpresscom.atlassian.net/browse/${key})

## Task Summary
_Write a brief summary of the task here._

## 📝 Description
_Describe the issue or task here._

## ✅ Acceptance Criteria
- [ ] Clearly defined goal
- [ ] Measurable result
- [ ] Done when ___

## QA Checklist
- [ ] 

## ⏳ Subtasks
- [ ] 

## 📌 Updates
- ${moment().format("YYYY-MM-DD")} - Created

## Daily Note Reference
`;
	}

	/**
	 * Extract sprint name from Jira issue
	 */
	private extractSprintName(issue: any): string {
		const sprintField = issue.fields.customfield_10018;
		
		if (!sprintField || !Array.isArray(sprintField) || sprintField.length === 0) {
			return "";
		}

		const sprintObj = sprintField[0];
		
		if (typeof sprintObj === "string") {
			const match = sprintObj.match(/name=([^,]+)/);
			return match ? match[1] : "";
		}
		
		return sprintObj.name || "";
	}

	/**
	 * Remove existing card containing the given key from all sections (improved version)
	 */
	private removeExistingCard(sections: any[], key: string) {
		for (const section of sections) {
			const lines = section.body.split('\n');
			const filteredLines: string[] = [];
			let i = 0;
			let removedCount = 0;

			while (i < lines.length) {
				const line = lines[i];
				
				// Check if this line starts a card and contains our key
				// More robust check - look for the key in brackets or as ticket reference
				if (line.match(/^- \[[ xX]\]/) && (
					line.includes(`[${key}]`) || 
					line.includes(`${key}`) ||
					line.includes(`Ticket ${key}`)
				)) {
					removedCount++;
					console.log(`Removing existing card for ${key} from section "${section.name}"`);
					
					// Skip the main card line
					i++;
					
					// Skip all indented lines that belong to this card
					while (i < lines.length) {
						const nextLine = lines[i];
						
						// If next line is indented (starts with tab or spaces) or is a link, it belongs to this card
						if (nextLine.startsWith('\t') || 
							nextLine.startsWith('    ') ||
							nextLine.trim().startsWith('[') ||
							nextLine.trim().startsWith('#')) {
							i++;
							continue;
						}
						
						// If we hit another card, stop
						if (nextLine.match(/^- \[[ xX]\]/)) {
							break;
						}
						
						// If we hit a heading, stop
						if (nextLine.match(/^##/)) {
							break;
						}
						
						// If it's an empty line, check the next non-empty line
						if (nextLine.trim() === '') {
							let j = i + 1;
							while (j < lines.length && lines[j].trim() === '') {
								j++;
							}
							
							// If the next non-empty line is another card or heading, we're done
							if (j < lines.length && (
								lines[j].match(/^- \[[ xX]\]/) || 
								lines[j].match(/^##/)
							)) {
								break;
							}
							
							// Otherwise, skip this empty line and continue
							i++;
							continue;
						}
						
						// If we get here, we've reached content that doesn't belong to this card
						break;
					}
				} else {
					filteredLines.push(line);
					i++;
				}
			}
			
			if (removedCount > 0) {
				console.log(`Removed ${removedCount} duplicate cards for ${key} from section "${section.name}"`);
				
				// Rebuild section body and clean up extra newlines
				section.body = filteredLines.join('\n')
					.replace(/\n{3,}/g, '\n\n') // Collapse multiple newlines
					.replace(/^\n+/, '') // Remove leading newlines after heading
					.replace(/\n+$/, '\n'); // Ensure single trailing newline
				
				// Make sure we have the section heading
				if (!section.body.startsWith(`## ${section.name}`)) {
					section.body = `## ${section.name}\n\n` + section.body;
				}
			}
		}
	}

	/**
	 * Find the best section for a given Jira status based on predefined mappings
	 */
	private findBestSectionForStatus(status: string, sections: any[]): number {
		const statusLower = status.toLowerCase().trim();

		// Define the status mapping from Jira to Kanban sections
		const statusMapping: { [key: string]: string[] } = {
			"to do": ["to do"],
			"dev in progress": ["in progress"],
			"qa-feedback": ["in progress"],
			"dev done": ["dev done( in qa )", "dev done (in qa)", "dev done"],
			"ready to qa": ["dev done( in qa )", "dev done (in qa)", "dev done"],
			"pat": ["waiting for review"],
			"ready to live": ["waiting for review"],
			"done": ["added to live", "completed"]
		};

		// Check for exact mapping first
		for (const [jiraStatus, kanbanOptions] of Object.entries(statusMapping)) {
			if (statusLower.includes(jiraStatus)) {
				// Try to find the best matching section
				for (const kanbanSection of kanbanOptions) {
					for (let i = 0; i < sections.length; i++) {
						const sectionName = sections[i].name.toLowerCase().trim();
						if (sectionName === kanbanSection || sectionName.includes(kanbanSection)) {
							return i;
						}
					}
				}
			}
		}

		// Fallback: exact name match (case-insensitive)
		for (let i = 0; i < sections.length; i++) {
			if (sections[i].name.trim().toLowerCase() === statusLower) {
				return i;
			}
		}

		// Fallback: section name contains status
		for (let i = 0; i < sections.length; i++) {
			if (sections[i].name.toLowerCase().includes(statusLower)) {
				return i;
			}
		}

		// Fallback: status contains section name
		for (let i = 0; i < sections.length; i++) {
			if (statusLower.includes(sections[i].name.trim().toLowerCase())) {
				return i;
			}
		}

		// Final fallback to "To Do" section
		for (let i = 0; i < sections.length; i++) {
			const name = sections[i].name.toLowerCase();
			if (name.includes("to do") || name === "todo") {
				return i;
			}
		}

		// Default to first section
		return 0;
	}

	/**
	 * Create a kanban card for an issue
	 */
	private createKanbanCard(issue: any, summary: string): string {
		const key = issue.key;
		
		// Validate required data
		if (!key || !summary?.trim()) {
			console.warn(`Invalid issue data - key: ${key}, summary: ${summary}`);
			return "";
		}
		
		const safeFileName = this.createSafeFileName(summary);
		const notePathDisplay = `${this.settings.noteBasePath}/${safeFileName}`;
		
		// Extract and format sprint information
		let sprintTag = "";
		const sprintField = issue.fields.customfield_10018;
		if (sprintField && Array.isArray(sprintField) && sprintField.length > 0 && sprintField[0]?.name) {
			const sprintName = sprintField[0].name;
			// Extract sprint number or use full name, make it hashtag-friendly
			const sprintMatch = sprintName.match(/Sprint\s*(\d+)/i);
			if (sprintMatch) {
				sprintTag = `#sprint${sprintMatch[1]}`;
			} else {
				// Fallback: sanitize full sprint name for hashtag
				sprintTag = "#" + sprintName.replace(/\s+/g, '').toLowerCase();
			}
		}
		
		const noteLink = `\t[[${notePathDisplay}| Note Link]]`;
		const ticketLink = `\t[Ticket ${key}](https://indianexpresscom.atlassian.net/browse/${key})`;
		const prLink = `\t[PR Link]()`;
		
		// Build card with proper formatting
		const cardLines = [
			`- [ ] ${summary}`,
			noteLink,
			ticketLink,
			prLink
		];
		
		if (sprintTag) {
			cardLines.push(`\t${sprintTag}`);
		}
		cardLines.push('\n');
		
		return cardLines.join('\n');
	}

	/**
	 * Add a card to the beginning of a section
	 */
	private addCardToSection(section: any, card: string) {
		const lines = section.body.split('\n');
		const headingLine = lines[0] || `## ${section.name}`;
		
		// Find the first non-empty line after the heading to insert the card
		let insertIndex = 1;
		while (insertIndex < lines.length && lines[insertIndex].trim() === '') {
			insertIndex++;
		}
		
		// Build the new section body
		const beforeCard = lines.slice(0, insertIndex);
		const afterCard = lines.slice(insertIndex);
		
		// Ensure proper spacing
		const newLines = [...beforeCard];
		
		// Add a blank line after heading if not present
		if (newLines.length === 1) {
			newLines.push('');
		}
		
		// Add the card
		newLines.push(card);
		
		// Add spacing before existing content if any
		if (afterCard.length > 0 && afterCard.some((line: string) => line.trim() !== '')) {
			newLines.push('');
			newLines.push(...afterCard);
		}
		
		section.body = newLines.join('\n');
		
		// Ensure section ends with a single newline
		if (!section.body.endsWith('\n')) {
			section.body += '\n';
		}
	}

	/**
	 * Rebuild the complete kanban content from sections
	 */
	private rebuildKanbanContent(originalContent: string, sections: any[]): string {
		const preamble = originalContent.slice(0, sections[0].start);
		let rebuilt = preamble;
		
		for (let i = 0; i < sections.length; i++) {
			const section = sections[i];
			rebuilt += section.body;
			
			// Ensure proper spacing between sections
			if (i < sections.length - 1 && !section.body.endsWith('\n\n')) {
				if (!section.body.endsWith('\n')) {
					rebuilt += '\n';
				}
			}
		}
		
		return rebuilt;
	}

	/**
	 * Load plugin settings
	 */
	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	/**
	 * Save plugin settings and reschedule sync
	 */
	async saveSettings() {
		await this.saveData(this.settings);
		this.schedulePeriodicSync(); // Reschedule when settings change
	}
}

/**
 * Settings tab for configuring the plugin
 */
class JiraKanbanSettingTab extends PluginSettingTab {
	plugin: JiraKanbanPlugin;

	constructor(app: App, plugin: JiraKanbanPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.createEl("h2", { text: "Jira Kanban Sync Settings" });

		// Jira API URL setting
		new Setting(containerEl)
			.setName("Jira API URL")
			.setDesc("Full Jira API search endpoint with JQL query (e.g., https://yourdomain.atlassian.net/rest/api/3/search?jql=assignee=currentUser())")
			.addText(text => text
				.setPlaceholder("https://yourdomain.atlassian.net/rest/api/3/search?jql=...")
				.setValue(this.plugin.settings.jiraApiUrl)
				.onChange(async (value) => {
					this.plugin.settings.jiraApiUrl = value.trim();
					await this.plugin.saveSettings();
				})
			);

		// Email setting
		new Setting(containerEl)
			.setName("Email")
			.setDesc("Your Jira account email address")
			.addText(text => text
				.setPlaceholder("you@example.com")
				.setValue(this.plugin.settings.email)
				.onChange(async (value) => {
					this.plugin.settings.email = value.trim();
					await this.plugin.saveSettings();
				})
			);

		// API Token setting
		new Setting(containerEl)
			.setName("API Token")
			.setDesc("Jira API token from your Atlassian account settings")
			.addText(text => text
				.setPlaceholder("your-api-token")
				.setValue(this.plugin.settings.apiToken)
				.onChange(async (value) => {
					this.plugin.settings.apiToken = value.trim();
					await this.plugin.saveSettings();
				})
			);

		// Sync interval setting
		new Setting(containerEl)
			.setName("Sync Interval (hours)")
			.setDesc("How often to automatically sync from Jira (0 = manual only)")
			.addText(text => text
				.setPlaceholder("12")
				.setValue(String(this.plugin.settings.syncIntervalHours))
				.onChange(async (value) => {
					const num = parseFloat(value);
					this.plugin.settings.syncIntervalHours = isNaN(num) ? 12 : num;
					await this.plugin.saveSettings();
				})
			);

		// Kanban file name setting
		new Setting(containerEl)
			.setName("Kanban File Name")
			.setDesc("Name of the markdown file containing your kanban board")
			.addText(text => text
				.setPlaceholder("Daily Task Kanban.md")
				.setValue(this.plugin.settings.kanbanFileName)
				.onChange(async (value) => {
					this.plugin.settings.kanbanFileName = value.trim();
					await this.plugin.saveSettings();
				})
			);

		// Note base path setting
		new Setting(containerEl)
			.setName("Task Notes Folder")
			.setDesc("Folder path where individual task notes will be created")
			.addText(text => text
				.setPlaceholder("Tasks")
				.setValue(this.plugin.settings.noteBasePath)
				.onChange(async (value) => {
					this.plugin.settings.noteBasePath = value.trim();
					await this.plugin.saveSettings();
				})
			);

		// Manual sync button
		new Setting(containerEl)
			.setName("Manual Sync")
			.setDesc("Immediately sync Jira tasks to your kanban board")
			.addButton(button => {
				button.setButtonText("Sync Now")
					.setCta()
					.onClick(async () => {
						new Notice("Syncing Jira tasks...");
						await this.plugin.syncJiraToKanban();
						new Notice("Sync complete!");
					});
			});
	}
}