---
title: "Skills 및 MCP 관리"
created: 2026-09-17
updated: "2026-12-26"
description: "사용 여부와 인증을 분리해 공통·프로젝트 스킬과 서비스 묶음 MCP 연결을 관리합니다. 기본 project-setting, compact-docs, helper-agents 스킬, 프로젝트별 재정의, 서비스 묶음, 안전한 Cloudflare 통합, 브라우저 직접 OAuth, 도구 탐색, 세션 동기화, 가져오기, 제거 가능한 기본 스킬을 다룹니다."
상위파일: "MOC.md"
---

관련 결정: [관리형 스킬 라이브러리](../../../.mew/docs/decisions/0140-managed-skill-library.md), [묶음 기반 MCP 관리](../../../.mew/docs/decisions/0141-grouped-mcp-management.md), [네이티브 MCP 출처](../../../.mew/docs/history/decisions/0157-mew-native-agent-harness-management.md).

<a id="mew-common-mcp"></a>

## Mew 공통 MCP

소유자 계정으로 **에이전트 패널 → MCP 관리 → 연결 추가**를 엽니다. **모든 프로젝트(공통)** 또는 **이 프로젝트**를 고르고 빠른 템플릿을 선택하거나 **원격 URL (HTTP)**, **로컬 명령 (stdio)**, **JSON (고급)** 중 하나를 입력한 뒤 **저장** 또는 **저장 후 연결**을 클릭합니다. 프로젝트 전용으로 새로 만든 연결은 다른 프로젝트에서는 꺼진 상태로 시작합니다. 서버 행이나 상세 패널의 **연결**, **로그인**, **내 브라우저에서 로그인** 버튼으로도 바로 연결할 수 있습니다.

서버는 해당 프로젝트의 최종 사용 설정과 묶음 사용 스위치가 모두 켜져 있고, 저장된 연결 상태가 **연결됨**일 때만 Mew ACP 대화에 포함됩니다. 로그인이 필요 없는 로컬 명령이나 원격 서버를 포함해 처음 사용하기 전에는 소유자가 연결과 필요한 로그인을 완료해야 합니다. 켜져 있지만 아직 연결되지 않은 서버는 목록과 상세 패널에 경고가 표시되어 활성화되지 않은 이유를 확인할 수 있습니다. 비소유자 계정에는 소유자의 연결 또는 로그인을 기다리고 있다는 안내가 표시됩니다. 사용 스위치가 꺼져 있는 상태에서도 인증을 미리 준비할 수 있습니다.

원격 MCP 서버에 OAuth가 필요한 경우 브라우저에서 공급자 페이지를 열어 연결을 승인합니다. 사용자 기기에서 호스트로 loopback 콜백이 도달하지 못하면 리다이렉트된 콜백 URL을 Mew에 붙여 넣어 대기 중인 인증을 완료합니다.

**연결** 과정에서 Mew는 MCP 초기화 핸드셰이크를 수행하고, 서버가 도구를 제공하면 `tools/list`를 조회해 확인된 도구 수와 이름을 기록합니다. 에이전트 패널 헤더의 MCP 아이콘, 세션 정보 팝오버, MCP 관리 헤더 바에서 현재 대화에 로드된 공통 MCP 서버를 확인할 수 있습니다. 준비된 선택 항목이 현재 대화와 다를 때는 런타임이 세션 재로드를 지원하면 **현재 대화에 적용**, 그렇지 않으면 **새 대화로 적용**으로 바인딩을 즉시 갱신할 수 있으며, 나중에 대화를 새로 시작하거나 비우거나 불러올 때 반영할 수도 있습니다. 같은 공통 연결과 저장된 인증 정보는 에이전트 권한이 있는 모든 계정이 런타임과 프로젝트를 넘나들며 함께 사용합니다. Mew 바깥에서 직접 실행한 CLI는 자체 설정을 그대로 유지합니다.

Claude, Codex 등 지원하는 출처에 이미 등록된 서버를 재사용하려면 **외부 연결**을 열어 항목을 선택한 뒤 **Mew로 가져오기**를 누릅니다. Mew는 지원하는 설정을 변환해 가져오며 원본 출처는 보존합니다. 가져온 뒤에는 바로 이동해 연결할 수 있는 **Mew MCP에서 연결**과, 원본 네이티브 파일에 쓰기 권한이 있을 때 선택할 수 있는 **원본 중복 삭제**를 제공합니다. 이름 충돌이나 지원하지 않는 설정이 있으면 원본을 덮어쓰지 않고 오류를 표시합니다. 지원하지 않는 네이티브 옵션이 있다면 설정을 임의로 누락하지 말고 원하는 동작에 맞는 공통 정의를 직접 작성합니다. 네이티브 OAuth 토큰은 복사하지 않으므로 첫 공통 연결 시 새로 승인이 필요할 수 있습니다. 가져온 네이티브 정의는 해당 런타임에서 제거하거나 끄지 않는 한 계속 독립적으로 로드됩니다.

연결 제어 영역에서는 마지막 확인 상태, 확인된 도구, 유형별 오류 안내(명령어 누락, 환경 변수 누락, 인증 만료, 네트워크 시간 초과)를 보여 주며 재시도나 취소를 지원합니다. 진행 중인 로그인 창을 닫으면 해당 작업은 취소되지만 이미 저장된 자격 증명은 유지됩니다. 사용 스위치를 꺼도 인증은 유지됩니다. **로그아웃**(외부 편집기에서는 **연결 해제**)은 공통 연결에 저장된 인증만 지우며, 연결 정의를 삭제하거나 공급자 측 승인을 철회하지는 않습니다.

**연결됨** 상태는 서버의 실시간 상태를 계속 감시한 결과가 아니라 마지막으로 검증된 준비 상태를 기록합니다. 이후 도구 실행 중 토큰 만료, HTTP 401/403, 서버 프로세스 중단 등으로 런타임 브리지가 실패하면, Mew는 다음 대화가 오래된 상태로 멈추지 않도록 저장된 상태를 **로그인 필요** 또는 **연결 오류**로 자동 낮춥니다. 이후 소유자가 다시 연결한 뒤 대화에 변경 사항을 적용할 수 있습니다.

Mew 공통 정의와 자격 증명은 이 설치 환경의 모든 계정이 공유하는 비공개 서버 데이터입니다. 에이전트 권한이 있는 계정은 목록을 조회·사용하고 프로젝트별 사용 여부를 바꿀 수 있습니다. 에이전트 권한이 있는 소유자는 공통 사용 여부, 묶음, 정의, 가져오기, 원본 설정, 인증을 관리합니다. 로그아웃하면 해당 연결을 사용하는 모든 계정의 인증이 함께 해제됩니다. 계정을 삭제해도 공통 연결은 유지됩니다. 기존 계정별 비공개 레지스트리는 자동으로 승격되지 않고 보존되므로, 소유자가 공통 정의로 명시적으로 등록하거나 가져와야 합니다. 자세한 내용은 [묶음 관리 계약](../../../.mew/docs/development/mcp-management.md), [공통 MCP 계약](../../../.mew/docs/development/shared-mcp.md), [연결 준비 상태 결정](../../../.mew/docs/decisions/0128-shared-mcp-readiness.md)을 참고합니다.

<a id="usage"></a>

## 사용 방법

에이전트 패널 상단에서 책 아이콘은 **Skills 관리**, 플러그 아이콘은 **MCP 관리**를 엽니다. 두 기능 모두 세션이 연결되기 전에도 사용할 수 있습니다. 톱니바퀴 아이콘은 별도의 [에이전트 기본 지침 설정](../guides/project-setup.md#edit-the-shared-guidance-file)을 엽니다.

<a id="skills"></a>

### Skills

기본 목록에는 스킬 이름당 실제로 적용되는 항목이 한 행씩 표시됩니다. 각 행에서 설명, 적용 범위, 켜기/끄기 스위치를 확인할 수 있으며, 스킬을 선택하면 설명과 지침을 읽을 수 있습니다. **출처**를 펼치면 현재 사용하는 경로, 중복된 외부 출처, 포함된 파일을 확인할 수 있습니다.

- **모든 프로젝트(공통)**는 이 Mew 설치의 모든 프로젝트와 런타임에서 사용할 수 있게 합니다. **이 프로젝트**는 프로젝트 전용 스킬을 저장하거나 공통 스킬의 켜기/끄기 설정을 프로젝트별로 재정의합니다. **공통 설정 사용**을 누르면 프로젝트 재정의가 해제됩니다.
- **추가**는 공통 또는 프로젝트 범위로 새 스킬을 만듭니다. Codex나 Claude 전용 폴더를 고르지 않고도 관리형 스킬을 편집하고 저장할 수 있습니다.
- **외부에서 발견** 탭은 지원하는 네이티브 폴더에서 찾은 스킬을 표시합니다. 항목을 선택해 공통 또는 프로젝트 범위로 가져올 수 있습니다. 가져오기 시 부속 파일을 함께 복사하고 원본은 유지하며, 안전하지 않은 링크나 이미 존재하는 대상 경로는 거부합니다. 외부 출처는 가져오기 전까지 활성 Mew 등록으로 동작하지 않습니다.
- **꺼짐**으로 설정하면 스킬 파일은 유지하되 Mew 추천 목록과 자동 워크플로 선택에서 제외합니다. **삭제**는 확인을 거쳐 관리형 사본이나 기본 제공 등록을 제거합니다. 외부 원본은 그대로 유지됩니다. 프로젝트 재정의를 제거해도 공통 기본값이 자동으로 켜지지는 않습니다.
- **기본 제공 스킬** 탭에서 제거한 기본 스킬을 명시적으로 복원할 수 있습니다. 일반 조회, 업데이트, 세션 시작 과정에서는 제거된 기본 스킬을 다시 등록하지 않습니다.

Mew는 문서화 워크플로 4종, 커밋 워크플로, `mew-project-setting`, `compact-docs`, `helper-agents`를 기본 제공합니다. 문서화 워크플로에는 교정 및 번역 보조 스킬이 포함되며, 이러한 내부 의존 스킬은 별도의 활성 행으로 표시되지 않습니다. 패키지 원본은 읽기 전용이지만 등록과 활성화 여부는 제어할 수 있습니다. 같은 이름의 프로젝트 스킬을 추가하면 패키지 워크플로를 프로젝트에 맞게 재정의할 수 있습니다.

변경 사항은 대기 중인 요청이 실행되는 시점을 포함해 다음 에이전트 요청에 전달되는 카탈로그부터 반영됩니다. Mew의 Codex와 Claude 세션은 각 런타임의 네이티브 자동 스킬 카탈로그를 억제하며, 다른 런타임에도 동일한 선택 정책이 전달됩니다(네이티브 억제는 검증되지 않음). 이미 진행 중인 대화 본문은 그대로 유지됩니다. 이 설정은 파일 도구를 제한하거나 Mew 바깥에서 실행한 CLI에는 영향을 주지 않습니다.

<a id="mcp"></a>

### MCP

기본 목록은 등록된 연결을 서비스 묶음별로 정리해 보여 줍니다. 서버 행에서 개별 사용 여부와 저장된 연결 상태를 확인할 수 있습니다. 묶음 제목을 누르면 목록을 접거나 펼칩니다. 묶음 옆의 숫자는 사용 중인 구성원 수를 나타내며 실시간 서버 정상 작동 수가 아닙니다. 연결 이름이나 묶음 이름으로 검색할 수 있습니다.

- **모든 프로젝트(공통)**를 선택해 설치 기본값을 바꾸거나, **이 프로젝트**를 선택해 현재 프로젝트의 사용 여부를 재정의합니다. **공통 설정 사용**을 누르면 프로젝트 재정의가 해제됩니다.
- 묶음을 끄면 각 연결의 개별 선택을 유지한 채 구성원 전체를 선택에서 제외합니다. 다시 켜면 기존 개별 선택이 복원됩니다. 인증 정보도 그대로 유지됩니다.
- 소유자는 묶음을 추가하거나 이름을 바꾸고 연결을 배정할 수 있습니다. 묶음을 해제해도 연결과 인증은 유지되며 각 연결의 개별 사용 설정이 그대로 적용됩니다. 묶음 구성은 모든 프로젝트에서 공유하고, 사용 여부만 범위 선택기로 조절합니다.
- 공식 Cloudflare 엔드포인트는 하나의 Cloudflare 묶음으로 제안됩니다. 원하면 다른 묶음으로 옮기거나 묶음 없음으로 둘 수 있습니다.

**Cloudflare API** 도우미를 사용하면 `https://mcp.cloudflare.com/mcp`로 명시적으로 전환할 수 있습니다. 먼저 통합 API 연결을 추가하거나 선택해 연결한 뒤, 필요한 도구와 계정 권한이 정상적으로 노출되는지 확인합니다. 그런 다음 도우미로 돌아와 선택한 범위에서 끌 Mew 전용 연결을 고릅니다. 전용 연결 비활성화 기능은 통합 연결이 저장된 **연결됨** 상태일 때만 사용할 수 있습니다. 기존 정의, 인증, 외부 원본은 그대로 보존됩니다. 통합 API 외의 워크플로에는 전용 서버가 여전히 유용할 수 있으므로 Mew가 이를 자동으로 끄지 않습니다.

설치 전체의 원본 설정, 전역 네이티브 설정, 현재 프로젝트 및 하위 프로젝트 설정을 보려면 **외부 연결**을 엽니다. 범위와 에이전트로 필터링하거나 이름으로 검색할 수 있습니다. 출처 상세에서는 런타임, 경로, 읽기 전용 사유를 확인할 수 있습니다. 이러한 네이티브 정의는 Mew 묶음 스위치와 무관하게 독립적으로 로드될 수 있습니다.

지원하는 네이티브 서버 설정에서는 **추가**, **편집**, **이동**, **삭제**를 사용할 수 있습니다. 이동은 같은 런타임 안에서만 가능합니다. 삭제는 확인을 거쳐 서버 항목 하나를 제거합니다. 패키지와 심볼릭 링크 출처는 읽기 전용입니다. 네이티브 출처를 편집해도 서버가 자동 연결되거나 세션이 재시작되지는 않습니다.

<a id="preservation-and-access"></a>

### 보존 및 접근 권한

범위 선택기는 공용 키보드·터치 선택 컴포넌트를 사용합니다. 저장하지 않은 편집 내용이 있을 때 화면을 이동하거나 닫으려면 변경 내용을 버릴지 확인해야 합니다. 저장에 실패하면 작성 중인 초안이 보존되며, 이전 리비전 충돌이나 대상 경로 충돌 시 기존 파일이 보호됩니다. 모바일에서는 **목록으로** 버튼을 눌러 상세 화면에서 나갑니다. `Esc`와 뒤로 가기는 관리 대화 상자보다 현재 열린 선택 팝업을 먼저 닫습니다.

공통 스킬과 네이티브 전역 설정은 서버 OS 사용자에게 귀속되며 Mew 계정들이 공유합니다. 관련 API는 기존 `agent` 권한을 요구합니다. 공통 MCP 관리는 소유자 권한이 필요하며, 프로젝트 MCP 사용 설정은 에이전트 권한이 있는 계정이 변경할 수 있습니다. 자세한 내용은 [접근 제어 계약](../../../.mew/docs/development/access-control.md)을 참고합니다.

로컬 모델로 스프라이트를 생성하려면 선택적으로 [별도 프로젝트의 local-sprites MCP 연결](local-sprites.md)을 설정할 수 있습니다. 생성 코드, 모델, Python 의존성은 Mew에 포함되지 않습니다.

<a id="mew-project-setting-skill"></a>

## Mew 프로젝트 설정 스킬

에이전트 입력창에서 `/mew-project-setting`을 사용하면 새 프로젝트를 설정하거나 기존 프로젝트를 조정·복구할 수 있습니다. [기본 스킬](../../../resources/skills/mew-project-setting/SKILL.md)은 사용자의 구상과 기능 명세를 바탕으로 편집 가능한 빌드·배포 버튼과 브라우저 미리보기, APK 다운로드 같은 결과물을 구성합니다. 기존 스크립트와 설정을 우선 활용하고 부족한 부분은 에이전트와 함께 조사하며, 설정 도중 실패가 발생해도 프로젝트 생성이나 편집 자체가 막히지 않도록 처리합니다.

이 스킬은 프로젝트의 기존 담당 문서와 문서 `description`을 통해 Mew 문서를 유지 관리합니다. 기본적으로 변경 기능에 대한 테스트를 포함해 구현 전에 테스트를 작성하거나 갱신합니다. 필수 Mew 동작과 문서 설정을 제외한 구체적인 지침(기본 TDD 워크플로 포함)은 사용자 지시나 다른 스킬로 대체할 수 있습니다. 기존 프로젝트 규칙과 실행 제한은 그대로 적용되며, 배포 동작을 준비하는 것만으로 실제 배포가 승인되지는 않습니다.

활성화, 제거, 복원은 다른 기본 제공 스킬과 같은 방식으로 관리합니다. 특정 프로젝트에만 지침을 맞춤화하려면 `mew-project-setting`이라는 이름의 프로젝트 스킬을 추가합니다. 이렇게 하면 패키지를 수정하지 않고 공통 원본만 재정의됩니다.

<a id="compact-docs-skill"></a>

## Compact Docs 스킬

에이전트 입력창에서 `/compact-docs`를 사용하면 서술이 긴 위키나 기술 문서를 문맥 손실 없이 간결한 목록, 표, 범위가 명확한 링크로 압축할 수 있습니다. [기본 스킬](../../../resources/skills/compact-docs/SKILL.md)은 범위, 조건, 예외, 간단한 근거, 원문 그대로 보호해야 하는 요소(명령어, 경로, 날짜, 미측정 표시 등)와 유효한 프런트매터를 유지하면서 군더더기 서술을 줄입니다. 활성화, 제거, 복원, 프로젝트별 재정의는 다른 기본 제공 스킬과 동일하게 관리합니다.

<a id="helper-agents-skill"></a>

## 도우미 에이전트 스킬

"이 변경을 Codex에게 검토받아 줘"처럼 다른 에이전트를 불러 달라고 요청하거나, 에이전트 입력창에서 `/helper-agents`를 사용합니다. [기본 스킬](../../../resources/skills/helper-agents/SKILL.md)이 Mew 터미널에서 다른 에이전트를 시작해 작업을 맡기고, 끝날 때까지 기다렸다가 답변을 읽습니다. 사용자가 다른 에이전트를 요청할 때만 적용됩니다.

- **지켜보기와 직접 조작**: 에이전트가 도우미의 이름을 알려 줍니다. Mew의 아무 터미널 탭에서나 `hc attach <name>`을 실행합니다. 설치 프로그램으로 Mew를 설치했다면 `herdr-core attach <name>`을 실행합니다. `Ctrl+\`를 누르면 도우미를 실행한 채로 빠져나옵니다.
- **질문에 답하기**: 폴더를 신뢰할지, 작업을 승인할지 CLI가 물으면 도우미가 멈춥니다. 도우미에 연결해 직접 답해 주세요. 에이전트는 대신 답하지 않습니다.
- **로그인과 한도**: 도우미는 Mew 대화의 설정이 아니라 자기 CLI의 로그인, 사용 한도, 권한 모드를 사용합니다.

도우미는 세션 카드로 표시되지 않습니다. 에이전트는 작업을 마치면 자신이 시작한 도우미를 제거합니다. 남아 있는 도우미는 Mew 터미널 탭에서 `hc ls`로 확인할 수 있습니다. Claude Code와 Codex는 작업이 끝났거나 사용자가 필요할 때 상태를 알리지만, 다른 CLI는 알리지 않을 수 있습니다. 활성화, 제거, 복원, 프로젝트별 재정의는 다른 기본 제공 스킬과 동일하게 관리합니다.

<a id="mew-specific-commit-skill"></a>

## Mew 전용 커밋 스킬

커밋 워크플로는 **Skills 관리**에서 다른 공통 스킬과 함께 표시됩니다. 편집 가능한 공통 사본은 `<DATA_DIR>/skills/commit/SKILL.md`에 저장되며, 직접 수정하기 전까지는 패키지 템플릿이 기본값으로 사용됩니다. 프로젝트별 재정의로 자체 커밋 워크플로를 둘 수도 있습니다. 저장 시 사용자 편집이 보존되며, 워크플로를 끄거나 제거하면 자동 참조되지 않습니다.

Mew의 `/commit`과 **AI 자동 커밋**은 활성화된 최종 워크플로를 사용합니다. 꺼져 있더라도 비활성화된 지침을 덧붙이지 않은 채 Git 패널의 내장 계획 형식과 검증은 계속 사용할 수 있습니다. 커밋 실행 권한은 여전히 사용자 또는 공통 커밋 설정에서 주어지며, 스킬을 켜는 것만으로 커밋이 승인되지는 않습니다. 런타임별 사본은 설치하지 않습니다.

기본 커밋 스킬은 저장소의 커밋 메시지 언어에 맞는 글쓰기·교정 스킬이 있으면 실제 원문을 읽어 제목과 본문을 다듬도록 지시합니다. 한국어 `korean-writing-reviewer`, 영어 `writing-clearly-and-concisely`, 일본어 `yomiyasu`, 중국어 간체 `tech-doc-style-chinese` 등을 선택적으로 활용하며, 문서화 진입점을 통해 연결된 경우에도 문장 교정 단계만 적용합니다. 변경 사실, 용어, 불확실성, 기존 언어와 접두사는 그대로 보존하며 별도의 구조 설계, 번역, 점수 평가는 추가하지 않습니다. 사용 가능한 스킬이 없으면 설치나 추가 확인 없이 기존 규칙으로 작성합니다.

Git 패널의 `mew-commit-plan`과 `mew-commit-evidence`는 추가 파일 읽기와 도구 호출이 제한되므로 요청에 전문이 전달된 글쓰기 지침만 사용합니다. 스킬 이름이나 경로만으로는 원문이 자동 공급되지 않으며, 별도로 전달된 원문이 없으면 기존 규칙을 따릅니다. 교정 시에도 JSON 키, 파일 경로, 조각 번호, JSON 전용 응답 형식은 그대로 유지해야 합니다. 기본 템플릿이 바뀌어도 이미 생성된 사용자 스킬에는 자동 덮어쓰기되지 않으므로, 기존 파일에는 **Skills 관리**에서 필요한 지침만 직접 추가합니다.

변경 규모가 클 때는 반복되는 줄, 공통 전후 문맥, 동일한 변경 사전을 로컬에서 무손실 압축해 모든 변경 근거를 전달합니다. 한 패킷에 담기면 계획을 한 번 실행하고, 여러 패킷으로 나뉘면 모든 패킷을 읽어 근거를 합친 뒤 계획을 세웁니다. 크기나 압축 때문에 파일이 누락되지 않습니다. 변경 목적 기록은 실제 Git 객체와 일치할 때만 참조하며 소스 주석이나 임베딩은 필요하지 않습니다. 분석 단계만 압축하고 실제 커밋에는 완전한 원본을 사용합니다. 세부 형식, 제한, 원본 재확인 계약은 [AI 커밋 실행 계약](../../../.mew/docs/development/agent-sessions.md#git-ai-commit-jobs)을 따릅니다.

**AI 자동 커밋**은 실제 커밋 전에 파일별 계획을 검증하며, 일반 대화의 `/commit`에서도 에이전트가 승인된 범위 안에서 같은 절차를 따릅니다. 구체적인 실행 및 취소 범위는 [Git 사용 가이드](../guides/projects.md#git-operations-panel)를 따릅니다.

<a id="language-specific-documentation-skills"></a>

## 언어별 문서화 스킬

Mew는 한국어, 영어, 일본어, 중국어 간체용 문서화 스킬을 제공합니다. **Skills 관리**에서 원문을 확인할 수 있습니다. 패키지 원본은 읽기 전용이며 각 워크플로를 끄거나 제거하고 명시적으로 복원할 수 있습니다. 등록된 프로젝트 스킬은 같은 이름의 공통 스킬보다 우선합니다. 네이티브 사본은 가져오기를 해야 활성화되며, 목록에서는 경쟁하는 활성 행이 아니라 출처로 표시됩니다.

| 기본 원문 언어 | 스킬 |
| --- | --- |
| 한국어 | [korean-technical-docs](../../../resources/skills/korean-technical-docs/SKILL.md) |
| 영어 | [english-technical-docs](../../../resources/skills/english-technical-docs/SKILL.md) |
| 일본어 | [japanese-technical-docs](../../../resources/skills/japanese-technical-docs/SKILL.md) |
| 중국어 간체 | [chinese-technical-docs](../../../resources/skills/chinese-technical-docs/SKILL.md) |

새 문서의 기본 원문 언어는 **설정 → 언어 → 문서·지침**에서 정합니다. 기본값인 **답변 언어에 따름**은 답변 언어를 따르고, 답변이 **화면 언어에 따름**이면 요청이 이루어진 화면의 실제 언어를 사용합니다. 사용자가 지정한 문서 언어와 기존 프로젝트·파일의 언어 요구 사항이 기본값보다 우선하므로, 설정을 바꾼다고 기존 문서가 다른 언어로 다시 쓰이지는 않습니다. 별도 지정이나 화면 언어가 없으면 현재 답변 언어 지침과 사용자 메시지를 기준으로 원문 언어를 판별합니다. 직접 편집한 언어 지침은 임의로 재해석하거나 덮어쓰지 않습니다.

`project-context-text.ts`는 같은 요청에서 읽은 문서 또는 답변 언어 지침과 일치하고 활성화되어 있는 문서화 스킬 경로만 전달합니다. 언어를 판별할 수 없으면 활성화된 언어 진입점들과 선택 기준을 전달합니다. 해당 워크플로를 끄면 다음 요청부터 자동 참조가 제거됩니다. 문서 작업에서는 원문 언어 스킬로 구조와 문장을 다듬고 정확성을 검토합니다. 번역 요청이 있으면 확정한 원문에서 각 대상 언어로 직접 번역한 뒤 대상 언어 스킬로 표현과 의미를 검토합니다. 원문 언어가 한국어로 고정되어 있지 않으며, 번역 요청 없이는 다른 언어판을 자동으로 만들거나 수정하지 않습니다. 프로젝트 자동 안내를 끄면 이 문서화 연결 안내도 함께 꺼집니다. 독립적인 활성 스킬 카탈로그는 계속 **Skills 관리** 설정을 따릅니다.

언어별 진입점은 문서화 각 단계를 연결하며, 각 단계에서는 아래 전문 스킬의 원문을 직접 읽어 적용합니다. 한국어 원문은 한국어로 교정해 확정한 뒤 다른 언어로 직접 번역하고, 영어 원문은 영어로 교정해 확정한 뒤 다른 언어로 직접 번역합니다. 대상 언어의 번역 교정과 문장 교정을 마친 뒤 최종 번역 검토를 수행합니다.

| 단계 | 실제 설치된 스킬 및 선정 이유 |
| --- | --- |
| 문서 구조 | [documentation](https://github.com/mcollina/skills/tree/main/skills/documentation): Diátaxis 기반 독자 목표와 문서 유형별 정보 순서를 다룹니다. |
| 한국어 교정 | [korean-writing-reviewer](https://github.com/CreatoonForge/korean-writing-reviewer): 기술 문서 프로필과 문장 호응, 문단 흐름, 원문 보호 기준을 포함합니다. |
| 영어 교정 | [writing-clearly-and-concisely](https://github.com/softaworks/agent-toolkit/tree/main/skills/writing-clearly-and-concisely): 문단 구성, 어휘 관계, 간결한 문장 다듬기에 초점을 맞춥니다. |
| 일본어 교정 | [yomiyasu](https://github.com/nanaism/yomiyasu): 기술·비즈니스 문서 참고 기준, 조건과 행위자를 보존하는 교정, 검사 스크립트를 제공합니다. |
| 중국어 간체 교정 | [tech-doc-style-chinese](https://github.com/Fenng/Tech-Doc-Style-Chinese): 사용법·API·운영 문서를 다루며 기계 구문을 구분하면서 긴 문장, 용어, 표기를 정리합니다. |
| 번역 및 검토 | [translating-products-skill](https://github.com/BrunoMiguens/translating-products-skill)의 `translating-core`, `translating-documentation`, `translating-korean`, `translating-japanese`, `translating-chinese`, `reviewing-translations`: 의미 번역, 문서 구문 보호, 언어별 번역 교정, 최종 대조 검토의 책임을 나눕니다. 영어 번역 교정은 core와 영어 교정 스킬을 함께 사용합니다. |

원본은 저장소의 `resources/skills/`에, 연결 지침은 `resources/skills/technical-docs-common/`에 있습니다. 외부 스킬 11개는 원문, 참고 문서, 스크립트, 라이선스를 보존한 채 `.vendor/`에 설치되어 있습니다. 이 경로는 외부 스킬 패키지이므로 사람이 작성하는 현재 문서의 `description` 목록에 섞지 않습니다. [의존성 기록](../../../resources/skills/dependencies.json)에는 저장소, 고정 커밋, 파일별 SHA-256 해시, 언어별 역할이 기록되어 있습니다. 원본은 수정하지 않으며, 업데이트할 때는 새 원본과 설정 파일을 비교해 기록과 검증을 함께 갱신합니다. 외부 스킬은 실행 시점에 다시 내려받지 않습니다.

소스 설치와 사전 빌드 실행 파일은 런타임 설정 파일로 중복 복사하지 않고 같은 패키지를 사용합니다. 원문 확정은 요청된 작업 안의 검토 단계이므로 이미 받은 편집·번역 승인을 반복 요청하지 않습니다. 구조 스킬의 폴더 구성 및 후속 질문과 번역 스킬의 설정 요구 사항은 기존 프로젝트 정책과 확정된 독자·언어·말투·승인 범위에 맞춰 적용합니다. 프로젝트의 서브에이전트 권한 규칙을 따르며, 실제로 수행하지 않은 독립 검토나 원어민 검토를 완료했다고 보고하지 않습니다.

`server/documentation-skills.test.ts`는 언어 설정, 후속 요청, 원문 보존, 전문 스킬 연결, 원본 해시, 스킬 조회를 검증하고, `server/release-runtime.test.ts`는 배포판에 포함되는 원문, 참고 문서, 라이선스, 검사 스크립트의 범위를 검증합니다.

<a id="supported-locations"></a>

## 지원 위치

외부 스킬 가져오기 후보와 네이티브 MCP 설정 위치는 아래와 같습니다. `CODEX_HOME`, `CLAUDE_CONFIG_DIR`/`MEW_AGENT_CONFIG_DIR`, `XDG_CONFIG_HOME`, `KIMI_CODE_HOME`, `HERMES_HOME`, `OPENCLAW_STATE_DIR`/`OPENCLAW_CONFIG_PATH`, `GEMINI_HOME`과 Mew 런타임 설정의 해당 환경 변수를 반영합니다. 사용자 지정 실행 인자에 들어 있는 임의 설정 경로, 프로필, 추가 스킬 경로는 자동으로 해석하지 않습니다.

<a id="skills-1"></a>

### Skills

관리형 공통 스킬은 `<DATA_DIR>/skills`, 관리형 프로젝트 스킬과 재정의는 가장 가까운 프로젝트 경계의 `.mew/skills`를 사용합니다. 아래 폴더는 가져오기를 위한 읽기 전용 탐색 출처이며 활성 Mew 저장 대상이 아닙니다.

| 출처 | 전역 | 프로젝트 |
| --- | --- | --- |
| 공용 | `~/.agents/skills` | `.agents/skills` |
| Codex | `~/.codex/skills` | `.codex/skills` |
| Claude | `~/.claude/skills` | `.claude/skills` |
| Cursor | `~/.cursor/skills` | `.cursor/skills` |
| OpenCode | `~/.config/opencode/skills` | `.opencode/skills` |
| Kimi Code | `~/.kimi-code/skills` | `.kimi-code/skills` |
| Prime Agent | `~/.prime/agent/skills` | `.prime/agent/skills` |
| Antigravity | `~/.gemini/antigravity/skills` | `.agent/skills` |
| Hermes | `~/.hermes/skills` | 공용 스킬 위치 사용 |
| OpenClaw | `~/.openclaw/skills` | `skills` |

탐색은 각 스킬 진입점에서 멈추며 그 안의 중첩 의존 스킬까지 개별 노출하지 않습니다. Kimi와 Prime의 루트 수준 `.md` 원본은 `<name>/SKILL.md` 형식으로 가져올 수 있습니다. 기존 `.kimi/skills`와 `~/.gemini/antigravity-cli/skills`도 함께 탐색합니다. 플러그인 캐시와 시스템 폴더는 외부 출처로 표시되며 안전하지 않은 링크는 가져올 수 없습니다. 이전 캐시 버전이 외부 목록에 보일 수는 있지만 자동으로 활성화되지는 않습니다. 하위 프로젝트와 형제 프로젝트는 제외되므로 해당 프로젝트를 열어 라이브러리를 관리합니다.

<a id="mcp-1"></a>

### MCP

| 런타임 | 전역 | 프로젝트 | 서버 키 |
| --- | --- | --- | --- |
| Codex | `~/.codex/config.toml` | `.codex/config.toml` | `mcp_servers` |
| Claude | `~/.claude.json` | `.mcp.json` (공유), 전역 파일 내 `projects[절대경로]` (개인) | `mcpServers` |
| Cursor | `~/.cursor/mcp.json` | `.cursor/mcp.json` | `mcpServers` |
| OpenCode | `~/.config/opencode/opencode.json`, `.jsonc` | `opencode.json`, `.jsonc` | `mcp` |
| Kimi Code | `~/.kimi-code/mcp.json` | `.kimi-code/mcp.json` | `mcpServers` |
| Prime Agent | `~/.prime/agent/settings.json` | `.prime/agent/settings.json` | `mcpServers` |
| Antigravity CLI/IDE | `~/.gemini/config/mcp_config.json` | `.agents/mcp_config.json` | `mcpServers` |
| Hermes | `~/.hermes/config.yaml` | 없음 | `mcp_servers` |
| OpenClaw | `~/.openclaw/openclaw.json` | 없음 | `mcp.servers` |

기존 `.kimi/mcp.json`과 `~/.gemini/antigravity/mcp_config.json`도 파일이 있으면 함께 표시됩니다. Claude에서 사용자 지정 `CLAUDE_CONFIG_DIR`을 쓰는 경우 해당 경로 안의 `.claude.json`을 읽습니다. Codex와 Claude 플러그인 캐시 안의 `.mcp.json`, `mcp.json`, `mcp_config.json`은 읽기 전용입니다. Mew 공통 MCP는 설치 전용 비공개 레지스트리를 사용하며 네이티브 설정을 다른 런타임으로 자동 복제하지 않습니다.

<a id="saving-and-applying"></a>

## 저장 및 적용

관리 창은 저장 시 기존 리비전과 충돌을 검사하고 실패하면 작성 중인 초안을 유지합니다. 네이티브 출처 편집에서도 문법과 이동 충돌을 검사합니다. 네이티브 출처 편집은 MCP 서버를 연결하거나 세션을 재시작하지 않으므로 해당 런타임의 적용 및 신뢰 설정을 함께 확인합니다. Mew 공통 MCP는 위에서 설명한 명시적 연결·인증 제어를 제공합니다. 스킬 해석은 [스킬 라이브러리 계약](../../../.mew/docs/development/skill-library.md), 묶음과 사용 설정은 [MCP 관리 계약](../../../.mew/docs/development/mcp-management.md), 네이티브 저장은 [하네스 계약](../../../.mew/docs/development/agent-harness.md)을 따릅니다.

<a id="sources"></a>

## 출처

통합 API 엔드포인트와 전용 서버 역할은 [Cloudflare 공식 MCP 서버 문서](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/)를 따릅니다.

설정 위치와 형식은 [Codex MCP](https://developers.openai.com/codex/mcp/), [Claude MCP](https://code.claude.com/docs/en/mcp), [Claude skills](https://code.claude.com/docs/en/skills), [Cursor skills](https://cursor.com/docs/skills), [Cursor MCP](https://cursor.com/docs/mcp), [OpenCode skills](https://opencode.ai/docs/skills/), [OpenCode MCP](https://opencode.ai/docs/mcp-servers/), [Kimi 설정](https://www.kimi.com/code/docs/en/kimi-code-cli/configuration/config-files), [Prime skills](https://github.com/PrimeIntellect-ai/prime-agent/blob/main/packages/coding-agent/docs/skills.md), [Prime MCP](https://github.com/PrimeIntellect-ai/prime-agent/blob/main/packages/coding-agent/README.md#mcp-integrations), [Hermes MCP](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp/), [OpenClaw skills](https://docs.openclaw.ai/tools/skills), [OpenClaw MCP](https://docs.openclaw.ai/tools/mcp), [Antigravity MCP](https://antigravity.google/docs/cli/mcp/)의 공식 문서와 소스 코드를 기준으로 확인했습니다.
