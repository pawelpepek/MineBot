// A node:test reporter writing JUnit XML with one <testsuite> per test file, for the CI
// test report (dorny/test-reporter). Node's own junit reporter puts top-level tests straight
// under <testsuites>, which that report skips as if there were no tests.
//   node --test --test-reporter=./scripts/junitReporter.js --test-reporter-destination=test-results/node.xml
// Only top-level tests are listed: a failing subtest fails its parent, and a describe() block
// would show as one case.
const path = require('node:path')

module.exports = async function * junitReporter (source) {
  const suites = new Map() // file → test cases, in the order they finished
  for await (const event of source) {
    if (event.type !== 'test:pass' && event.type !== 'test:fail') continue
    const { name, nesting, file, details, skip, todo } = event.data
    if (nesting !== 0) continue
    const suite = file ? path.relative(process.cwd(), file).replaceAll('\\', '/') : 'node:test'
    if (!suites.has(suite)) suites.set(suite, [])
    suites.get(suite).push({
      name,
      seconds: (details.duration_ms ?? 0) / 1000,
      skipped: skip !== undefined || todo !== undefined,
      error: event.type === 'test:fail' ? details.error?.cause ?? details.error : null
    })
  }
  yield toXml(suites)
}

function toXml (suites) {
  const lines = []
  let tests = 0
  let failures = 0
  let seconds = 0
  for (const [suite, cases] of suites) {
    const failed = cases.filter(c => c.error).length
    const skipped = cases.filter(c => c.skipped && !c.error).length
    const time = cases.reduce((sum, c) => sum + c.seconds, 0)
    tests += cases.length
    failures += failed
    seconds += time
    lines.push(`\t<testsuite name="${escape(suite)}" tests="${cases.length}" failures="${failed}" errors="0" skipped="${skipped}" time="${time.toFixed(3)}">`)
    for (const c of cases) {
      const open = `\t\t<testcase name="${escape(c.name)}" classname="${escape(suite)}" time="${c.seconds.toFixed(3)}"`
      if (c.error) {
        const message = String(c.error.message ?? c.error)
        lines.push(`${open}>`, `\t\t\t<failure message="${escape(message)}">${escape(c.error.stack ?? message)}</failure>`, '\t\t</testcase>')
      } else if (c.skipped) {
        lines.push(`${open}>`, '\t\t\t<skipped/>', '\t\t</testcase>')
      } else {
        lines.push(`${open}/>`)
      }
    }
    lines.push('\t</testsuite>')
  }
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<testsuites tests="${tests}" failures="${failures}" time="${seconds.toFixed(3)}">`,
    ...lines,
    '</testsuites>',
    ''
  ].join('\n')
}

// Text for an XML attribute or element: markup escaped, colour codes and characters XML 1.0 forbids dropped.
function escape (text) {
  return String(text)
    .replace(/\u001b\[[0-9;]*m/g, '') // eslint-disable-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '') // eslint-disable-line no-control-regex
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
