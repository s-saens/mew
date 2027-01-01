import type { UiLocale } from '@mew/ui/i18n-core'

const en = {
  title: 'Skills', search: 'Search skills', installed: 'My skills', external: 'Import', defaults: 'Removed built-ins',
  common: 'All projects', project: 'This project', enabled: 'On', sources: 'Sources', currentSource: 'Effective source',
  duplicateSources: 'Other sources', defaultSource: 'Mew built-in', managedSource: 'Mew library', externalSource: 'External original',
  add: 'Add skill', restore: 'Restore', import: 'Import', storageScope: 'Save to', 
  empty: 'No skills added.', externalEmpty: 'No external skills found.',
  externalHint: 'Skills found in Claude, Codex, and other tools. Importing makes a copy and leaves the original in place.',
  intro: 'Instructions that agents follow for a specific kind of task, such as writing documents or committing.',
  
  saved: 'Saved. Changes apply from the next request.',
  removed: 'Removed. Built-in skills can be restored here.', imported: 'Imported into the skill library.', updated: 'Changed. Applies from the next request.',
  removeBuiltin: 'Remove this built-in skill? It will stay removed until you restore it.',
  removeManaged: 'Delete this skill and its included files from the Mew library? External originals stay in place.',
  editing: 'Edit instructions', content: 'Skill instructions', description: 'Skill description',
  included: 'Included files', newSkill: 'New skill', name: 'Name', 
}
type Copy = { [K in keyof typeof en]: string }

export const skillLibraryCopy: Record<UiLocale, Copy> = {
  en,
  ko: {
    title: 'Skills', search: '스킬 검색', installed: '내 스킬', external: '가져오기', defaults: '삭제한 기본 스킬',
    common: '모든 프로젝트', project: '이 프로젝트', enabled: '켜짐', sources: '출처', currentSource: '사용하는 원본',
    duplicateSources: '다른 출처', defaultSource: 'Mew 기본 제공', managedSource: 'Mew 라이브러리', externalSource: '외부 원본',
    add: '스킬 추가', restore: '복원', import: '가져오기', storageScope: '저장 범위', 
    empty: '추가한 스킬이 없습니다.', externalEmpty: '발견한 외부 스킬이 없습니다.',
    externalHint: 'Claude, Codex 등에서 찾은 스킬입니다. 가져오면 사본을 만들고 원본은 그대로 둡니다.',
    intro: '문서 작성이나 커밋처럼 특정 작업을 할 때 에이전트가 따르는 지침입니다.',
    
    saved: '저장했습니다. 다음 요청부터 적용됩니다.',
    removed: '제거했습니다. 기본 제공 스킬은 여기서 복원할 수 있습니다.', imported: '스킬 라이브러리로 가져왔습니다.', updated: '변경했습니다. 다음 요청부터 적용됩니다.',
    removeBuiltin: '기본 제공 스킬을 제거할까요? 직접 복원하기 전까지 다시 추가하지 않습니다.',
    removeManaged: 'Mew 라이브러리에서 이 스킬과 포함된 파일을 삭제할까요? 외부 원본은 그대로 유지합니다.',
    editing: '지침 수정', content: '스킬 지침', description: '스킬 설명',
    included: '포함된 파일', newSkill: '새 스킬', name: '이름', 
  },
  ja: {
    title: 'Skills', search: 'スキルを検索', installed: 'マイスキル', external: '取り込み', defaults: '削除した標準スキル',
    common: 'すべてのプロジェクト', project: 'このプロジェクト', enabled: '有効', sources: '提供元', currentSource: '使用する原本',
    duplicateSources: 'その他の提供元', defaultSource: 'Mew標準', managedSource: 'Mewライブラリ', externalSource: '外部の原本',
    add: 'スキルを追加', restore: '復元', import: '取り込む', storageScope: '保存先の範囲', 
    empty: '追加したスキルはありません。', externalEmpty: '外部スキルは見つかりませんでした。',
    externalHint: 'ClaudeやCodexなどで見つかったスキルです。取り込むとコピーを作成し、元のスキルはそのまま残します。',
    intro: '文書作成やコミットなど、特定の作業でエージェントが従う手順です。',
    
    saved: '保存しました。次のリクエストから適用されます。',
    removed: '削除しました。標準スキルはここで復元できます。', imported: 'スキルライブラリに取り込みました。', updated: '変更しました。次のリクエストから適用されます。',
    removeBuiltin: 'この標準スキルを削除しますか？復元するまで再追加されません。',
    removeManaged: 'このスキルと付属ファイルをMewライブラリから削除しますか？外部の原本は保持されます。',
    editing: '手順を編集', content: 'スキルの手順', description: 'スキルの説明',
    included: '付属ファイル', newSkill: '新しいスキル', name: '名前', 
  },
  'zh-CN': {
    title: 'Skills', search: '搜索技能', installed: '我的技能', external: '导入', defaults: '已移除的内置技能',
    common: '所有项目', project: '此项目', enabled: '已开启', sources: '来源', currentSource: '使用的原件',
    duplicateSources: '其他来源', defaultSource: 'Mew 内置', managedSource: 'Mew 技能库', externalSource: '外部原件',
    add: '添加技能', restore: '恢复', import: '导入', storageScope: '保存范围', 
    empty: '尚未添加技能。', externalEmpty: '未发现外部技能。',
    externalHint: '在 Claude、Codex 等工具中找到的技能。导入会创建副本，原件保持不变。',
    intro: '智能体在撰写文档、提交代码等特定任务中遵循的说明。',
    
    saved: '已保存。更改从下次请求开始生效。',
    removed: '已移除。内置技能可在此恢复。', imported: '已导入技能库。', updated: '已更改。从下次请求开始生效。',
    removeBuiltin: '移除此内置技能吗？在您恢复之前不会重新添加。',
    removeManaged: '从 Mew 技能库删除此技能及其附带文件吗？外部原件保持不变。',
    editing: '编辑说明', content: '技能说明', description: '技能描述',
    included: '附带文件', newSkill: '新技能', name: '名称', 
  },
}
