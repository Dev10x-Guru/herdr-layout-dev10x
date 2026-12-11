# Orchestrator and Dev10x settings

## Orchestrator

The industry name for this role is an orchestrator (the orchestrator–workers
pattern); some frameworks call it a supervisor. Here it is one Claude Code
session that keeps track of every other session on the machine.

- It runs in the space named `orchestrator`, in the knowledge base folder, so the
  knowledge base is its working record.
- Its Claude session is named `orchestrator` from the start (`claude --name`), a
  name unique on the machine, so other sessions find it by that name. It keeps
  the name.
- Its short nickname is **DJ**: other sessions and you may call it that, it
  answers to both, and it uses DJ as its callsign on dev10x bus.
- Its first message gives it the job:
  1. List the sessions with `hc ls` and ListAgents, and reach them with
     SendMessage when it can.
  2. Join a message bus for the sessions SendMessage cannot reach: dev10x bus
     (`/dev10x-comm:bus start orchestrator orchestrator`, callsign DJ) when the `dev10x-comm`
     plugin is installed, or another bus already set up on the machine. With
     none, it says so and proposes installing dev10x bus, and installs only
     after you say yes.
  3. Tell you in a few lines which sessions wait on you, then wait for
     instructions.
- It does not change code in the other sessions' repos.
- It is reached from the `◎ Orchestrator` row at the top of the
  [sidebar](sidebar.md#the-orchestrator-row), or from Dev10x settings.
- It is separate from any coordinator session you already run; the desk never
  closes or replaces one.

## Dev10x settings

Herdr's Settings has fixed sections a layout cannot add to, so the desk has its
own settings card. The sidebar's gear opens it.

- **Herdr settings…** opens Herdr's own Settings.
- **Knowledge base:** the folder the Orchestrator works in, typed (Enter or
  Save) or chosen with "Choose…". It is saved in
  `~/.config/herdr-app/dev10x/orchestrator.json` as `{"kb": "/path"}`, outside
  the mod, so an update never overwrites it.
- Under the field it says whether the folder is an Obsidian vault, a plain
  folder (which works as it is), or missing.
- **With no folder:**
  - If the `obsidian` command is missing, it says so and links Obsidian's
    download page; the Obsidian app brings the command.
  - It offers to create a vault: a `KB` folder with `.obsidian` in it on each
    cloud drive found in the home folder (GDrive, Google Drive, Dropbox,
    OneDrive, pCloudDrive, Nextcloud, macOS CloudStorage), so it follows you to
    other computers. With no cloud drive, it offers `~/KB`. Clicking creates it
    and saves it as the knowledge base.
- **Orchestrator:** whether dev10x bus is installed. When it is not, "Copy
  commands" copies the two install commands:
  `claude plugin marketplace add Dev10x-Guru/dev10x-claude` and
  `claude plugin install dev10x-comm@Dev10x-Guru`.
- **Start the Orchestrator** (or **Show the Orchestrator** when it runs). It asks
  for a knowledge base first when none is set.

## Not tried by hand

- Starting the Orchestrator from the row and from the settings card.
- The settings card itself: it cannot be opened from the command line, so it was
  only checked to load.
- Creating a vault on a cloud drive.
