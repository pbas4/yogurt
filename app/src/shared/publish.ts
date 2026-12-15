export type PublishFields = { author: string; jira: string }
export type PublishSettingsValue = PublishFields & { vault: string }
export type PublishTarget = { kind: 'meeting'; id: string } | { kind: 'register' }
export type PublishPreview = { text: string; file: string; hash: string; update: boolean }
export type TaskChoice = { hash: string; use: 'existing' | 'separate' }
export type Filing = { notice: string } | { hash: string; matches: { file: string; action: string }[] }
export type PublishApi = {
  settings(): Promise<PublishSettingsValue>
  configure(fields: PublishFields): Promise<PublishSettingsValue>
  vault(choose: boolean): Promise<PublishSettingsValue>
  preview(target: PublishTarget): Promise<PublishPreview>
  save(target: PublishTarget, hash: string): Promise<'saved' | 'unchanged'>
  accept(key: string, choice?: TaskChoice): Promise<Filing>
}
