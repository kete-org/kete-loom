# Requirements

IDs are permanent. Status: planned, in-progress, met, deferred, dropped.

## Tools and loans
| ID | Requirement | Acceptance | Priority | Source | Phase | Status |
|----|-------------|------------|----------|--------|-------|--------|
| TOOL-01 | A volunteer adds a tool by name | A second tool with the same name is refused | must | from brief | - | planned |
| LOAN-01 | A volunteer lends a tool to a person for a number of days | The list shows the person and the due date | must | from brief | - | planned |
| LOAN-02 | Lending a tool that is out says who has it | The loan does not change | must | from brief | - | planned |
| LOAN-03 | A volunteer takes a tool back | The borrower's name is gone from the file | must | from brief | - | planned |
| LOAN-04 | A volunteer lists overdue tools, oldest first | A tool due yesterday is listed, one due tomorrow is not | must | from brief | - | planned |

## Quality
| ID | Requirement | Acceptance | Priority | Source | Phase | Status |
|----|-------------|------------|----------|--------|-------|--------|
| DATA-01 | A killed command never leaves a broken file | The file is replaced whole or not at all | must | from brief | - | planned |
| PERF-01 | 5,000 tools list in under a second | A test with 5,000 tools | should | from brief | - | planned |
| CLI-01 | Wrong usage prints the commands and exits 2 | `shelf nonsense` exits 2 | should | assumed | - | planned |
