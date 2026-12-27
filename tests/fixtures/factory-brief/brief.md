# Shelf

Problem and users:        A small library lends tools to neighbours. Volunteers track loans on paper and lose track of who has what.
Core value:               Always know who has which tool, and when it is due back.
User roles:               Volunteer: adds tools, lends and takes back. Everyone else has no access.
Main flows:               1. Add a tool by name. If the name exists, say so and add nothing.
                          2. Lend a tool to a named person for a number of days. If it is already out, say who has it.
                          3. Take a tool back. If it was not out, say so.
                          4. List tools that are overdue, oldest first.
Data:                     Tool names, borrower names, due dates. Borrower names are personal data; removed when the tool comes back.
Integrations:             none
Look and feel:            Command line. Short plain messages.
Stack and hosting:        Node.js 18 or later, no packages. Runs on one laptop.
Quality needs:            Works offline. 5,000 tools list in under a second. A killed command never leaves a broken file.
Out of scope:             Accounts, a web page, fines.
Done means:               1. I add "Drill", lend it to Ama for 7 days, and the list shows Ama and the date.
                          2. I lend it again and am told Ama has it.
                          3. I take it back and Ama's name is gone from the file.
                          4. An overdue tool shows up in the overdue list.
Budget and deadline:      none
