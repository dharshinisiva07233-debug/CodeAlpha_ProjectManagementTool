# TaskFlow: collaborative project management tool

## Run
1. Install Node.js 18 or newer.
2. In this folder: `npm install`, then `npm start`.
3. Open http://localhost:3000

To test real-time updates, register a second user in a private window, then use "Invite member" with that email.

## Required features
Auth, group projects, project boards, task cards, task assignment, comments, WebSocket updates and notifications.

## Extra features
Drag and drop, priorities, due dates with overdue highlight, labels, checklists, search, "My tasks" filter,
progress bar, activity log, @mentions, typing indicator, online members, dark mode, desktop notifications.

## Stack
Node.js, Express, Socket.IO, plain HTML/CSS/JavaScript. Passwords are hashed with scrypt; sessions are signed tokens.
Data is stored in `data.json`.

## API
POST /api/register, /api/login
GET /api/me; POST /api/notes/read
POST /api/projects; GET, DELETE /api/projects/:pid
POST /api/projects/:pid/members, /api/projects/:pid/tasks
PATCH, DELETE /api/tasks/:id; POST /api/tasks/:id/comments

## Before deploying
Use HTTPS, move data to a real database (MongoDB, PostgreSQL) and add login rate limiting.
