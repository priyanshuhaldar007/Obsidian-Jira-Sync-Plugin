# JIRA Kanban Sync Plugin for Obsidian

This plugin allows you to synchronize your JIRA sprint issues with an Obsidian Kanban board file. It provides a seamless integration between your JIRA project management and Obsidian note-taking workflow.

## Features

- Syncs JIRA sprint issues to an Obsidian Kanban board
- Maintains real-time synchronization with your JIRA sprints
- Allows you to view and track your JIRA tasks directly within Obsidian
- Preserves the Kanban board format while keeping data in sync with JIRA

## Installation

1. Open Obsidian Settings
2. Navigate to Third-party plugins
3. Click "Browse" and search for "JIRA Kanban Sync"
4. Install the plugin
5. Enable the plugin in your settings

## Configuration

1. Go to the plugin settings
2. Enter your JIRA credentials and URL
3. Select the JIRA project and sprint you want to sync
4. Choose or create a Kanban board file in your vault
5. Configure the sync frequency (optional)

## Usage

1. After configuration, your JIRA sprint issues will automatically sync to the specified Kanban board
2. The Kanban board will display your JIRA issues in their respective columns based on status
3. Any updates in JIRA will be reflected in your Obsidian Kanban board during the next sync

### Features in Detail

- **Automatic Sync**: Regular synchronization between JIRA and Obsidian
- **Status Mapping**: JIRA issue statuses are mapped to Kanban board columns
- **Issue Details**: View detailed JIRA issue information directly in Obsidian
- **Customizable Updates**: Configure which JIRA fields to sync

## Development

If you want to contribute to the development:

1. Clone this repository
2. Install dependencies with `npm install`
3. Make your changes in `main.ts`
4. Build with `npm run dev`
5. Copy the built files to your Obsidian plugins folder:
   - `main.js`
   - `manifest.json`
   - `styles.css` (if any)

### Manual Installation

If you want to install the plugin manually:

1. Download the latest release from the releases page
2. Extract the files to your vault's plugin folder: `<vault>/.obsidian/plugins/jira-kanban-sync/`
3. Reload Obsidian

## Requirements

- Obsidian v1.4.0 or higher
- Active JIRA account with API access
- Obsidian Kanban plugin installed

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request. For major changes, please open an issue first to discuss what you would like to change.

## Credits

- Created by [Priyanshu Haldar](https://github.com/priyanshuhaldar007/)
- Built using [Obsidian API](https://github.com/obsidianmd/obsidian-api)
- Makes use of JIRA REST API
