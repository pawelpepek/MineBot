const { postJson } = require('../net/httpJson')

// Asks basal-serve (/v1/systemone) the given questions about a state. → its answers by question.
async function askQuestions (url, state, questions, timeoutMs) {
  return (await postJson(`${url}/v1/systemone`, { state, questions }, timeoutMs)).answers
}

module.exports = { askQuestions }
