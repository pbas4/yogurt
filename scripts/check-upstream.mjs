import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'

const upstream = 'FrigadeHQ/yogurt'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

export function forkName(url) {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w-]+\/[\w.-]+?)(?:\.git)?$/.exec(url)
  if (!match || match[1].toLowerCase() === upstream.toLowerCase()) throw Error('Expected a personal GitHub fork as origin')
  return match[1]
}

function stable(tag) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw Error('Expected a stable Yogurt release')
  return tag
}

export async function checkRelease({ repo, base, tag, revision, included, dryRun, remoteHead, push, pulls, open }) {
  const head = 'feature/upstream-' + stable(tag)
  if (included) return tag + ' is already included.'
  if (dryRun) return tag + ' is available at ' + revision
  forkName('https://github.com/' + repo)
  const [existing] = await pulls(head)
  if (existing) return 'Existing ' + existing.state + ' PR for ' + tag + ' — ' + existing.html_url
  const prefix = 'https://github.com/' + repo + '/compare/' + base + '...'
  const compare = prefix + head + '?expand=1'
  const upstreamCompare = prefix + 'FrigadeHQ:' + revision
  const current = remoteHead(head)
  // Leave any work on a conflict resolution branch intact.
  if (current && current !== revision) return head + ' points to a different commit. Review ' + upstreamCompare
  if (!current) {
    try { push(head, revision) } catch {
      // Some releases change workflows which the default Actions token cannot publish.
      return [
        'Could not publish ' + head + '. Review ' + upstreamCompare,
        'From your fork checkout, create the release branch manually, then open ' + compare,
        '```sh', 'git fetch upstream refs/tags/' + tag,
        'git push --force-with-lease=refs/heads/' + head + ': origin ' + revision + ':refs/heads/' + head,
        '```',
      ].join('\n\n')
    }
  }
  try {
    return await open({
      head, base, draft: true, title: 'Update Yogurt to ' + tag,
      body: 'Review https://github.com/' + upstream + '/releases/tag/' + tag +
        '\n\nResolve conflicts on this branch. Use a merge commit to retain upstream history.',
    })
  } catch (error) {
    if (error.status !== 403) throw error
    return 'Open the update PR manually — ' + compare
  }
}

async function github(path, body) {
  const headers = { Accept: 'application/vnd.github+json' }
  if (process.env.GH_TOKEN) headers.Authorization = 'Bearer ' + process.env.GH_TOKEN
  const res = await fetch('https://api.github.com/repos/' + path, {
    headers, method: body ? 'POST' : 'GET', body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
  })
  if (!res.ok) throw Object.assign(Error('GitHub API ' + res.status + ' on ' + path), { status: res.status })
  return res.json()
}

if (import.meta.main) {
  const dryRun = !process.argv.includes('--prepare')
  const repo = process.env.GITHUB_REPOSITORY
  const base = process.env.BASE_BRANCH
  if (!dryRun && (!repo || !base || forkName(git('remote', 'get-url', '--push', 'origin')) !== repo)) {
    throw Error('Run --prepare from the fork workflow')
  }
  const tag = stable((await github(upstream + '/releases/latest')).tag_name)
  git('fetch', '--no-tags', '--no-recurse-submodules', 'https://github.com/' + upstream + '.git', 'refs/tags/' + tag)
  const revision = git('rev-parse', '--verify', 'FETCH_HEAD^{commit}')
  const { status } = spawnSync('git', ['merge-base', '--is-ancestor', revision, 'HEAD'])
  if (status !== 0 && status !== 1) throw Error('Cannot compare release history')
  const message = await checkRelease({
    repo, base, tag, revision, included: status === 0, dryRun,
    remoteHead: head => git('ls-remote', '--heads', 'origin', 'refs/heads/' + head).split('\t')[0],
    // Only create a missing ref. Even a concurrent update cannot be overwritten.
    push: (head, sha) => git('push', '--force-with-lease=refs/heads/' + head + ':', 'origin', sha + ':refs/heads/' + head),
    pulls: head => github(repo + '/pulls?' + new URLSearchParams({ state: 'all', base, head: repo.split('/')[0] + ':' + head })),
    open: async pr => (await github(repo + '/pulls', pr)).html_url,
  })
  console.log(message)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + '\n')
}
