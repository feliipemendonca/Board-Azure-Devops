function projectWebUrl(organization, projectName) {
  return `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(projectName)}`;
}

function workItemWebUrl(organization, projectName, id) {
  return `${projectWebUrl(organization, projectName)}/_workitems/edit/${id}`;
}

module.exports = {
  projectWebUrl,
  workItemWebUrl,
};
