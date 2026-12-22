FORMA — source files

Files:
- index.html       Page structure
- style.css        Design, layout, themes, responsive styles
- app.js           App behaviour, timer, expenses, notes, habits, music, Supabase auth/sync
- supabase_setup.sql  Database and private audio storage setup (already applied to the connected project)

Run locally:
1. Extract this folder.
2. Open the folder in VS Code.
3. Install the "Live Server" extension if needed.
4. Right-click index.html → Open with Live Server.
5. Use the local http://127.0.0.1:5500 address (not file://).
6. In Appearance → Cloud music storage, the Supabase URL and publishable key are prefilled.
7. Create an account or sign in.

Overview refresh: the home screen now has animated Music, Expenses, Focus, Notes and Habits cards, a daily intention field, and no zero-rupee balance tiles. Artist-style cover artwork cycles automatically; the record spins and the focus timer glows while running.

Tech used:
- HTML
- CSS
- JavaScript
- Supabase (PostgreSQL, Auth, Storage) configured with SQL

Do not add a Supabase service-role/secret key to frontend code. The publishable key is intended for browser use with the project's row-level security policies.


LOGIN PERSISTENCE
- FORMA now restores the Supabase session automatically when the page loads.
- It uses the same project-specific browser storage key across refreshes.
- Keep using the same Live Server origin (for example, always http://127.0.0.1:5500).
  localhost and 127.0.0.1 are different browser origins and do not share local storage.
- Do not clear browser site data if you want to remain signed in.
- If you previously signed in using another origin, sign in once on this origin.
