export type PublishFields = { author: string; jira: string; projectId: string; issueType: string }
export type PublishSettingsValue = PublishFields & { vault: string }
export type PublishTarget = { kind: 'meeting'; id: string } | { kind: 'action'; key: string } | { kind: 'register' }
export type PublishPreview = { text: string; file: string; hash: string; update: boolean }
export type JiraDraft = { site: string; summary: string; description: string; projectId: string; issueType: string }
export type PublishApi = {
  settings(): Promise<PublishSettingsValue>
  configure(fields: PublishFields): Promise<PublishSettingsValue>
  vault(choose: boolean): Promise<PublishSettingsValue>
  preview(target: PublishTarget): Promise<PublishPreview>
  save(target: PublishTarget, hash: string): Promise<'saved' | 'unchanged'>
  draft(key: string): Promise<JiraDraft>
  open(key: string, reviewed: JiraDraft): Promise<void>
}
