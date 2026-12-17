import type { Locale } from '../i18n-locales.ts'

const english = {
  unavailable: 'This public link is unavailable.', retry: 'Retry', select: 'Select a file.', empty: 'This folder is empty.',
  unsupported: 'This action is unavailable in a public document.', download: 'Download', files: 'Files', reload: 'Reload',
  plain: 'Source', rendered: 'Document', loading: 'Loading…',
  conflict: 'This document changed elsewhere. Reload to keep editing.', saveFailed: 'Could not save changes.',
}
export function publicSharePageCopy(locale: Locale): typeof english {
  if (locale === 'ko') return {
    unavailable: '사용할 수 없는 공개 링크입니다.', retry: '다시 시도', select: '파일을 선택하세요.', empty: '빈 폴더입니다.',
    unsupported: '공개 문서에서는 사용할 수 없는 기능입니다.', download: '다운로드', files: '파일', reload: '새로고침',
    plain: '원문', rendered: '문서', loading: '불러오는 중…',
    conflict: '다른 곳에서 문서가 바뀌었습니다. 새로고침한 뒤 다시 편집하세요.', saveFailed: '변경 사항을 저장하지 못했습니다.',
  }
  if (locale === 'ja') return {
    unavailable: 'この公開リンクは利用できません。', retry: '再試行', select: 'ファイルを選択してください。', empty: '空のフォルダーです。',
    unsupported: '公開文書では利用できません。', download: 'ダウンロード', files: 'ファイル', reload: '再読み込み',
    plain: 'ソース', rendered: '文書', loading: '読み込み中…',
    conflict: '文書が他の場所で変更されました。再読み込みしてから編集してください。', saveFailed: '変更を保存できませんでした。',
  }
  if (locale === 'zh-CN') return {
    unavailable: '此公开链接不可用。', retry: '重试', select: '请选择文件。', empty: '此文件夹为空。',
    unsupported: '公开文档不支持此操作。', download: '下载', files: '文件', reload: '刷新', plain: '源码', rendered: '文档', loading: '正在加载…',
    conflict: '文档已在其他地方更改。请刷新后继续编辑。', saveFailed: '无法保存更改。',
  }
  return english
}
