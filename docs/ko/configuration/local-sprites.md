---
title: "외부 local-sprites MCP 연결"
description: "Mew와 별도 도구인 local-sprites를 MCP로 연결해 이미지 전용 모델로 대표 이미지를 생성·선택하고 애니메이션 제작과 선택적 뮤펫 등록으로 이어가는 방법, 재사용 및 배포 경계를 안내합니다."
created: 2026-10-19
updated: 2026-10-19
상위파일: "agent-harness.md"
---

# 외부 local-sprites MCP 연결

`local-sprites`는 Mew와 분리된 오픈소스 도구입니다. 생성 코드, Python 의존성, 모델 가중치는 Mew 배포판에 포함되지 않습니다. 다른 MCP 클라이언트에서도 재사용할 수 있으며, 설치·모델·생성·검증 안내는 별도 프로젝트의 `README.md`에서 관리합니다. 이 경계는 [결정 0021](../../../.mew/docs/decisions/0021-external-local-sprites.md)을 따릅니다.

<a id="connect-to-codex"></a>

## Codex에 연결

현재 도구 소스는 `/home/saens/dev/local-sprites`에 있으며, 설치된 모델·가상 환경·작업 데이터는 `~/.local/share/mew-sprites`에 있습니다. 기존 데이터는 다시 내려받지 않고 그대로 유지됩니다. 신규 설치 시 기본 데이터 위치는 `~/.local/share/local-sprites`입니다.

아래는 Mew의 활성 `DATA_DIR`이 `/home/saens/dev/mew/.data`인 현재 설치 환경의 예시입니다. 다른 설치 환경에서는 소스, Python, 데이터, 스킨 경로를 실제 절대 경로로 바꾸어 사용합니다. 데이터 경로는 [Mew 데이터 위치](../../../.mew/docs/development/architecture.md#server-state-files-data)에서 확인할 수 있습니다.

```bash
"$HOME/.local/share/mew-sprites/venv/bin/python" \
  /home/saens/dev/local-sprites/register_mcp.py \
  --runtime codex \
  --python "$HOME/.local/share/mew-sprites/venv/bin/python" \
  --sprites-home "$HOME/.local/share/mew-sprites" \
  --skins-dir /home/saens/dev/mew/.data/mewpet/skins
```

기존 경로에 등록된 `local-sprites` 항목을 옮길 때는 `--replace`를 추가합니다. 다른 MCP 항목은 그대로 유지됩니다. 등록 과정에는 Mew 체크아웃이나 Node.js가 필요하지 않습니다. 다른 클라이언트에서는 `--print-config`로 출력된 stdio 설정을 해당 클라이언트 형식에 맞게 등록합니다. 뮤펫 등록이 필요하지 않다면 `--skins-dir`를 생략합니다.

<a id="use-in-chat"></a>

## 대화에서 사용

등록을 마친 뒤 Mew에서 **새 Codex 대화**를 열고 `local_sprite_status`로 설치 상태, GPU, 등록 경로를 확인합니다. 예를 들어 **"첨부한 이미지를 참고해 뮤펫을 그려 주세요. 대기, 걷기, 잡힘 애니메이션을 만들어 결과를 보여 주세요."**처럼 요청할 수 있습니다. 참고 이미지는 선택 사항이며, 에이전트가 접근할 수 있는 로컬 경로로 제공합니다.

에이전트는 먼저 `generate_character`를 통해 이미지 전용 모델로 대표 이미지를 생성하고 `get_sprite_job`과 `preview_character`로 결과를 보여 줍니다. 대표 이미지만 요청한 경우 이 단계에서 작업을 마칩니다. 사용자가 이미지를 선택하면 해당 `character_job_id` 또는 선택한 이미지의 로컬 경로를 `generate_sprites`에 전달해 애니메이션을 생성한 뒤 `preview_sprites`로 확인합니다. 생성 완료는 파일 준비가 끝났음을 의미하므로, 이미지 형태와 애니메이션 품질은 실제 결과물에서 직접 확인해야 합니다. 모션 생성은 현재 실험 단계로 외형 왜곡, 원치 않는 물체 생성, 루프 연결 부자연스러움 등이 남아 있어 원본 프레임과 GIF를 함께 점검해야 합니다.

사용자가 등록을 요청하면 `install_sprite_skin`이 지정된 `<DATA_DIR>/mewpet/skins` 경로에 스킨을 추가합니다. 이후 **설정 → 뮤펫**에서 해당 스킨을 선택합니다. 스킨 규격은 [스킨 형식](../../../.mew/docs/features/appearance-accounts-operations/mewpet-mascot-notifications-and-breaks.md#registering-skins-from-files)을 따르며, 생성 도구를 설치하거나 연결할 때 Mew를 다시 빌드하거나 재시작할 필요는 없습니다.
