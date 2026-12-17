import type { Locale } from '../i18n-locales'

const en = {
  title: 'Publishing', off: 'Private', view: 'Allow viewing', edit: 'Allow editing',
  viewBadge: 'Public: view only', editBadge: 'Public: editable', copyLink: 'Copy public link', descendants: 'Apply to all nested items',
  copied: 'Link copied',
  loadFailed: 'Could not load public access. Try again.', saveFailed: 'Could not save public access. Try again.',
  copyFailed: 'Could not copy the link. Select and copy the address.',
  linkUnavailable: 'The public address is unavailable. Reconnect and try again.',
}
type Copy = { [K in keyof typeof en]: string }

export const publicShareCopy: Record<Locale, Copy> = {
  en,
  ko: {
    title: '공개 설정', off: '비공개', view: '읽기 허용', edit: '편집 허용',
    viewBadge: '공개: 읽기 허용', editBadge: '공개: 편집 허용', copyLink: '공개 링크 복사', descendants: '하위 항목에도 모두 적용',
    copied: '링크를 복사했습니다',
    loadFailed: '공개 설정을 불러오지 못했습니다. 다시 시도해 주세요.', saveFailed: '공개 설정을 저장하지 못했습니다. 다시 시도해 주세요.',
    copyFailed: '링크를 복사하지 못했습니다. 주소를 선택해 복사해 주세요.',
    linkUnavailable: '공개 주소를 확인하지 못했습니다. 다시 연결해 시도해 주세요.',
  },
  ja: {
    title: '公開設定', off: '非公開', view: '閲覧を許可', edit: '編集を許可',
    viewBadge: '公開：閲覧のみ', editBadge: '公開：編集可', copyLink: '公開リンクをコピー', descendants: 'すべての下位項目にも適用',
    copied: 'リンクをコピーしました',
    loadFailed: '公開設定を読み込めませんでした。再試行してください。', saveFailed: '公開設定を保存できませんでした。再試行してください。',
    copyFailed: 'リンクをコピーできませんでした。アドレスを選択してコピーしてください。',
    linkUnavailable: '公開アドレスを確認できませんでした。再接続してお試しください。',
  },
  'zh-CN': {
    title: '公开设置', off: '不公开', view: '允许查看', edit: '允许编辑',
    viewBadge: '公开：仅查看', editBadge: '公开：可编辑', copyLink: '复制公开链接', descendants: '同时应用于所有下级项目',
    copied: '链接已复制',
    loadFailed: '无法加载公开设置，请重试。', saveFailed: '无法保存公开设置，请重试。',
    copyFailed: '无法复制链接，请选择并复制地址。',
    linkUnavailable: '无法获取公开地址，请重新连接后重试。',
  },
}
