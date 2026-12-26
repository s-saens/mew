# 웹훅 알림 설정하기

Mew 소유자 계정으로 로그인하세요. Mew 탭을 모두 닫아도 서버가 실행 중이면 알림을 보낼 수 있습니다. 브라우저 알림 권한은 없어도 됩니다.

## 수신 URL 준비하기

신뢰할 수 있는 HTTPS 주소를 사용하세요. URL, 토큰, 헤더 값은 공개하지 마세요. 알림에 에이전트 이름과 프로젝트 이름이 포함될 수 있습니다.

- [Discord](https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks) — 서버 설정에서 연동 → 웹훅을 엽니다. 웹훅을 만들고 알림을 받을 채널을 선택한 뒤 웹훅 URL을 복사합니다.
- [Slack](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/) — Slack 앱에서 Incoming Webhooks를 켭니다. 워크스페이스에 웹훅을 추가하고 채널 전송을 허용한 뒤 URL을 복사합니다.
- [Google Chat](https://developers.google.com/workspace/chat/quickstart/webhooks) — 브라우저에서 스페이스의 앱 및 통합 메뉴를 엽니다. 웹훅을 추가하고 저장한 뒤 `key`와 `token`이 포함된 전체 링크를 복사합니다.
- [Telegram](https://core.telegram.org/bots/tutorial) — @BotFather로 봇을 만들고 새 봇에 메시지를 보냅니다. `https://api.telegram.org/bot<TOKEN>/sendMessage`의 `<TOKEN>`을 봇 토큰으로 바꿉니다. [getUpdates](https://core.telegram.org/bots/api#getupdates) 응답이나 기존 봇이 받은 업데이트에서 해당 메시지의 `message.chat.id` 값을 확인해 **Chat ID**에 입력합니다.
- [ntfy](https://docs.ntfy.sh/publish/) — 추측하기 어려운 이름의 토픽을 구독합니다. `https://ntfy.sh/<topic>`에 토픽 이름을 넣습니다. 비공개 토픽이라면 **시크릿 / Bearer 토큰**에 `Bearer` 접두어를 뺀 토큰만 입력합니다. 자체 호스트를 사용한다면 형식에서 **ntfy**를 직접 선택합니다.
- **일반 JSON** — HTTP POST로 JSON을 받는 주소를 사용합니다. `X-Mew-Event`에서 이벤트를 확인하고 `X-Mew-Delivery`로 중복 전송을 걸러냅니다. 시크릿을 설정했다면 이를 키로 삼아 요청 본문 원본의 HMAC-SHA256 값을 16진수로 계산합니다. 앞에 `sha256=`을 붙여 `X-Mew-Signature-256`과 비교합니다.

## 웹훅 추가 및 테스트

1. **설정 → 알림 → 웹훅 발송 → 웹훅 추가**를 선택합니다.
2. URL을 붙여넣습니다. **자동 감지**로 인식하지 못하는 주소에는 일반 JSON을 보냅니다. 필요한 경우 형식을 직접 선택합니다.
3. 이벤트를 하나 이상 선택하고 **저장**을 누릅니다. 수정할 때 URL과 시크릿을 비워 두면 기존 값이 유지됩니다.
4. 저장한 웹훅 옆의 **테스트 발송**을 누르고 수신 채널에 테스트 메시지가 도착했는지 확인합니다.

## 알림이 오지 않을 때

**최근 전송 기록**에서 최근 10건의 결과를 확인합니다. HTTP 401 또는 403이면 토큰과 메시지 전송 권한을 확인하세요. HTTP 408, 429, 5xx 또는 네트워크 오류가 발생하면 첫 시도를 포함해 최대 세 번 전송합니다.

테스트는 성공했는데 알림이 오지 않으면 웹훅이 켜져 있고 해당 이벤트를 선택했는지 확인하세요. 전체 설정과 개별 웹훅 설정 중 한 곳이라도 자리 비움 조건을 켜면, 같은 계정의 Mew 창이 어느 기기에서든 화면에 보이고 포커스가 있을 때 자동 발송을 건너뜁니다.
