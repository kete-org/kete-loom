'use strict';

// One place that knows which tracker is which.
function openTracker({ kind = 'markdown', project = null, area = null }, root) {
  if (kind === 'jira') return require('./jira').openJira({ project, area });
  if (kind === 'azure-boards') return require('./azure-boards').openAzureBoards({ project, area });
  if (['markdown', 'kete'].includes(kind)) return require('./markdown').openMarkdown(root);
  throw new Error(`unknown tracker "${kind}"; use markdown, jira or azure-boards`);
}

module.exports = { openTracker };
