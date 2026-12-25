# The Microsoft Store page

What to fill in on Partner Center. Keep it true: Microsoft tests the app against it.

## Description

Worklyn needs git and at least one coding AI on your computer, signed in with your own account: Claude Code, Codex, Gemini CLI, GitHub Copilot CLI, Antigravity CLI or OpenCode. Those are separate products with their own terms and prices. Worklyn uses generative AI, live: check what it makes before you use it.

Worklyn is a team of AI agents that builds software with you, on your own computer.

Say what you want in plain words. A Manager turns it into a plan, and nothing starts before you approve it. Agents for design, backend, frontend and testing then work side by side, each in its own git branch. You see every change, try it, and accept it or ask for something else. Nothing is shipped without your yes.

Free and open source, under the Apache License 2.0.

## Product features

One line each, without bullets of our own:

- Projects and history stay on your computer
- Use the AI accounts you already have, and mix them
- Approve the plan before work starts, and review every change
- Watch every step live, or come back later to approve
- Invite colleagues and clients, each with their own access
- Switch between your own Worklyn and your teams'
- A terminal, tabs and pages side by side

## Short description

A team of AI agents that builds software with you, on your own computer. You approve the plan, and what ships.

## Search terms

ai agents, coding, developer tools, software team, git, code review, automation

## Properties

- Category: Developer tools
- Privacy policy: https://www.worklyn.team/privacy
- Website: https://www.worklyn.team
- Support: https://github.com/worklyn-ai/worklyn/issues
- Live generative AI: yes. People report bad content under Help, Report a problem.

- Personal information: yes, it stores the name and email address people type in, on their own computer.

## Picture captions

Pictures of the desktop app itself, not of the web page.

1. See what an agent did, try it, and accept it or ask for changes.
2. A goal becomes a plan of small tasks, and ships when you say so.
3. A Manager, an Architect, developers and a tester, ready to work.
4. Chat, tasks and a terminal in one window.
5. Invite your team and clients. You choose what each can open.
6. Business sees requests, dates and progress in plain words.
7. Clients ask, follow the work, and try the result.

## Why it needs runFullTrust

Worklyn is a desktop developer tool (Electron). It runs its own local server and starts programs the user has installed: git, coding AI command line tools, and terminals (PowerShell, Command Prompt, Git Bash). It reads and writes the project folders the user chooses. None of that is possible in an app container. It does not install drivers or services, and does not ask for administrator rights.

## Notes for the testers

1. Open Worklyn and choose "Start Worklyn here".
2. Watch or skip the guide, then create a workspace. The account is made on this computer only; any name, email and password (10 characters or more) will do.
3. Everything can be looked at without a coding AI. To let an agent work, install git and one coding AI, sign in to it, and add a folder as a project.

Closing the window leaves Worklyn near the clock. Right-click its icon to quit.
