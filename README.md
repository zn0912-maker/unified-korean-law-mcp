# 통합 한국 법령 MCP 게이트웨이

TypeScript와 MCP SDK v2의 Express 어댑터로 법제처 공식 OPEN LAW MCP 및 커뮤니티 Korean Law MCP의 도구를 한 곳에서 조회하고 호출합니다. 기본 HTTP 모드에서는 공식 도구를 익명으로 사용할 수 있습니다.

## 공개 주소로 연결하기

이 저장소는 공개 배포를 준비 중입니다. 배포 후 운영자가 안내하는 **HTTPS 주소 전체(`/mcp` 포함)**를 아래에 사용하세요. 로컬 주소와 `server.json`의 `.invalid` 주소는 웹 앱에 등록할 수 없습니다.

| 클라이언트 | 연결 방법 |
|---|---|
| ChatGPT 웹 | 설정 → 앱 → 고급 설정에서 개발자 모드를 켭니다. 앱 만들기에서 이름과 MCP 서버 URL을 입력하고 인증은 **없음**으로 저장합니다. 새 채팅에서 해당 앱을 선택합니다. 조직 계정은 앱 생성 권한이나 관리자 승인이 필요할 수 있습니다. [OpenAI 안내](https://help.openai.com/en/articles/12584461-developer-mode-and-full-mcp-connectors-in-chatgpt-beta) |
| Claude 웹 | 설정 → 커넥터 → 커스텀 커넥터 추가에서 이름과 같은 URL을 입력합니다. OAuth 항목은 비워 두고 추가한 뒤 채팅에서 커넥터를 켭니다. 조직에서 관리하는 경우 관리자가 조직 커넥터에 먼저 추가합니다. [Claude 안내](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |

연결 확인은 “`gateway_status`로 공식 도구 수를 알려줘” 다음에 “공식 도구로 관세법을 한 건 검색하고 출처를 알려줘”라고 요청하세요. 공식 도구에는 키가 필요 없습니다. 커뮤니티 도구가 필요하면 운영자가 제공하는 공용 한도를 사용하거나, 헤더를 설정할 수 있는 클라이언트에서 개인 OC를 `apikey`로 보냅니다. 키를 채팅에 붙여 넣지 마세요. 헤더 입력이 없는 웹 앱에서는 키 없는 연결을 기본으로 사용합니다. URL 쿼리는 클라이언트 설정·기록·프록시 로그에 남을 수 있어 운영자가 명시적으로 허용한 환경에서만 사용할 수 있습니다.

## 기준 서버와 운영 정책 비교

| 항목 | Korean Law MCP | 이 통합 서버 |
|---|---|---|
| 공개 주소와 등록 | 국내 공공 클라우드에서 `https://mcp.gomdori.app/law` 운영. Registry에 Streamable HTTP와 선택적 비밀 `apikey` 헤더 명시 | 운영자 소유 HTTPS 주소의 `/mcp`를 등록. 공식·커뮤니티 도구를 합치고 출처를 표시. Registry 초안에는 통합 서버의 이름과 별도 주소 사용 |
| 키 없는 연결 | 서버 운영자가 관리하는 공용 한도로 커뮤니티 도구를 제공 | 기본은 공식 도구. `ALLOW_PUBLIC_KLAW=true`이면 OC를 전달하지 않고 커뮤니티의 공용 경로를 사용. 게이트웨이에 공용 OC를 저장할 필요가 없음 |
| 개인 키 | 헤더, URL, 일부 도구 인자, 로컬 환경변수를 지원 | 요청 헤더 우선. URL은 기본 꺼짐. Bearer를 OC로 해석하지 않음. 서버 기본 OC는 stdio 전용 |
| 한도 | 기준 코드 기본값은 IP당 HTTP 분당 60회, 공용 도구 호출 분당 120회. 공용 호출의 IP별 몫과 24시간 한도는 구성 가능하며 소스 기본값은 0(해제). 운영자가 실제로 적용한 값은 별도 | 인스턴스 전체 HTTP 한도와 동시 처리 한도에 더해 익명 커뮤니티 도구 호출에만 최근 60초 6회·24시간 100회 적용. 목록 조회·공식 호출·개인 OC는 이 마지막 두 한도를 소모하지 않음 |

기준 서버가 HTTP 429를 반환하면 게이트웨이는 대기 시간을 알려줍니다. 익명 커뮤니티 도구 호출에서 받은 제한은 해당 프로세스의 익명 호출에 공유됩니다. 공식 서버로 자동 재호출하지 않습니다. [기준 README](https://github.com/chrisryugj/korean-law-mcp/blob/4ad2f960ed4319fe494ca93d55478d9bc6dcddd5/README.md) · [등록 정보](https://github.com/chrisryugj/korean-law-mcp/blob/4ad2f960ed4319fe494ca93d55478d9bc6dcddd5/server.json) · [기준 설정](https://github.com/chrisryugj/korean-law-mcp/blob/4ad2f960ed4319fe494ca93d55478d9bc6dcddd5/src/server/http-config.ts) · [공용 한도 구현](https://github.com/chrisryugj/korean-law-mcp/blob/4ad2f960ed4319fe494ca93d55478d9bc6dcddd5/src/lib/fallback-gate.ts)

## 실행

Node.js 22 이상에서 다음 명령을 실행합니다.

```sh
npm ci
npm test
npm start
```

클라이언트의 Streamable HTTP 주소는 `http://127.0.0.1:8080/mcp`입니다. 상태 확인은 `GET /health`, 업스트림별 도구 수와 장애 확인은 MCP 도구 `gateway_status`를 사용합니다. 표준 입출력 클라이언트에서는 빌드 후 `node dist/index.js --stdio`를 실행합니다. 환경 파일을 쓰려면 [.env.example](.env.example)을 로컬 `.env`로 복사한 뒤 `node --env-file=.env dist/index.js`로 실행합니다.

## 요청과 인증키의 흐름

1. [HTTP 진입점](src/http-server.ts)은 SDK의 Host 및 Origin 검사를 거쳐 요청을 [MCP 서버](src/mcp-server.ts)에 전달합니다. 게이트웨이 자체의 로그인, OAuth 토큰 발급·갱신, Bearer 검증은 구현되어 있지 않습니다. 접근 인증이 필요한 배포에서는 앞단에서 처리해야 합니다.
2. [인증키 추출](src/auth.ts)은 각 요청에서 `apikey`, `law-oc`, `x-law-oc`, `x-api-key` 헤더 순으로 첫 번째 비어 있지 않은 값을 개인 법제처 OC로 사용합니다. `Authorization`은 OC로 사용하거나 업스트림에 전달하지 않습니다. HTTP에서는 서버의 기본 OC를 빌려 쓰지 않습니다. stdio에서만 `DEFAULT_LAW_OC`, 다음으로 `LAW_OC`를 읽습니다.
3. [라우터](src/router.ts)는 공식 도구 목록을 공통으로 조회합니다. 커뮤니티 목록은 개인 OC가 있거나 `ALLOW_PUBLIC_KLAW=true`일 때 조회합니다. [업스트림 클라이언트](src/upstream.ts)는 커뮤니티 서버에만 OC를 `apikey` 헤더로 전달하며 리디렉션을 따르지 않습니다. 원격 주소에 OC를 보낼 때는 HTTPS가 필요합니다.
4. [메모리 캐시](src/cache.ts)는 **도구 목록**을 보관합니다. 커뮤니티 목록은 OC의 HMAC-SHA256 값으로 분리합니다. 도구 호출은 원래 제공자로 전달하고 결과에 출처를 붙입니다. 이름이 겹치면 커뮤니티 도구에 `klaw_` 접두사를 붙입니다. 한쪽이 실패해도 다른 서버로 호출을 바꾸지 않습니다.

## 운영 설정

| 변수 | 기본값과 동작 |
|---|---|
| `HOST`, `PORT` | `127.0.0.1`, `8080` |
| `ALLOWED_HOSTS`, `ALLOWED_ORIGINS` | 쉼표로 구분한 호스트 이름. Host 기본값은 로컬 주소이며 Origin 기본값은 Host 목록입니다. SDK는 Origin이 있는 요청의 호스트 이름을 검사합니다. |
| `ALLOW_OC_QUERY` | 기본 `false`. 호환을 위해 `true`로 켜면 헤더가 없을 때 `?oc=`를 읽습니다. URL은 프록시와 접근 로그에 남을 수 있습니다. |
| `ALLOW_PUBLIC_KLAW` | 기본 `false`. 켜면 OC 없이 커뮤니티 도구도 조회하며 사용 가능 여부는 해당 서버가 결정합니다. |
| `UPSTREAM_TIMEOUT_MS` | 기본 12000ms. 연결부터 해당 목록 조회 또는 호출까지 적용합니다. |
| `MCP_REQUESTS_PER_MINUTE` | 기본 600. 프로세스당 1분 고정 구간에서 모든 클라이언트가 공유하는 `/mcp` 요청 한도입니다. 초과 시 HTTP 429와 `Retry-After`를 반환합니다. 상태 확인은 별도입니다. |
| `MCP_MAX_CONCURRENT_REQUESTS` | 기본 16. 처리 중인 MCP 요청이 가득 차면 HTTP 429와 재시도 시간을 반환합니다. |
| `PUBLIC_KLAW_CALLS_PER_MINUTE`, `PUBLIC_KLAW_CALLS_PER_DAY` | 각각 기본 6, 100. 공용 커뮤니티 도구 호출 시도를 전송 직전에 집계하며 실패해도 차감합니다. 초과 시 MCP 도구 오류와 대기 시간을 반환합니다. |
| `TOOL_CACHE_TTL_MS`, `CACHE_HMAC_SECRET` | 기본 30분. 비밀값을 생략하면 프로세스마다 무작위 값을 생성합니다. |
| `OPEN_LAW_URL`, `KOREAN_LAW_URL` | 각각 `https://www.law.go.kr/lawmcp`, `https://mcp.gomdori.app/law`. 커뮤니티 주소의 운영자는 전달한 OC를 받습니다. |

Docker로 로컬 실행할 때는 다음 명령을 사용합니다. 공개 주소로 운영하는 경우 허용 호스트와 브라우저 Origin을 실제 호스트 이름으로 지정하고 프록시의 키·URL 로깅 정책을 확인하세요.

```sh
docker build -t law-gateway .
docker run --rm -p 127.0.0.1:8080:8080 law-gateway
```

## Cloud Run 및 Registry 공개 준비

1. 기존 Dockerfile로 이미지를 빌드하고 위 로컬 명령으로 검사합니다. [Cloud Run 서비스 템플릿](deploy/cloud-run.yaml)의 이미지 참조(가능하면 digest)와 허용 호스트를 실제 값으로 교체합니다. 예시는 컨테이너 포트 8080, 최소 0·최대 1 인스턴스, 동시 요청 8개, 요청 제한 시간 45초입니다. 개인 OC 환경변수는 설정하지 않습니다.
2. 운영자 승인 후 대상 프로젝트·리전에서 이미지를 게시하고 서비스를 생성합니다. 익명 웹 클라이언트가 접속하려면 Cloud Run 호출에 공개 접근을 허용해야 합니다. URL에 개인 키를 넣는 호환 모드는 공개 예시에서 꺼져 있습니다. 기본 플랫폼 요청 로그도 확인하세요.
3. 배포된 호스트를 `ALLOWED_HOSTS`로 설정하고 필요한 Origin 호스트만 허용합니다. 외부에서 `/health`와 무키 `/mcp` 목록 및 검색을 확인한 후 주소를 공지합니다. 한도는 프로세스 메모리에 있어 재시작하면 초기화됩니다. 비용 상한이 필요하면 별도 승인 후 프로젝트 수준의 비용 통제를 설정하세요. 최대 인스턴스는 비용 보증이 아닙니다. [Cloud Run 최대 인스턴스](https://docs.cloud.google.com/run/docs/configuring/max-instances-limits)
4. [server.json](server.json)의 예약 예시 주소를 검증한 HTTPS 주소로 교체합니다. 원격 전용 등록에는 npm 패키지가 필요 없습니다. 소유자 GitHub 네임스페이스로 Registry에 인증하고 공개 주소 검증 후 등록합니다. [Registry 원격 서버 안내](https://modelcontextprotocol.io/registry/remote-servers)

## 검증

다중 인스턴스에서는 각 인스턴스가 독립적으로 요청을 집계합니다. 서비스 전체 또는 사용자별 한도가 필요하면 앞단에서 설정하세요. 운영 프록시에서는 원본 요청 URL, 인증 헤더, 요청 본문을 접근 로그에 기록하지 않도록 설정하고 테스트용 값으로 로그를 확인하세요. Host와 Origin은 호스트 이름 단위로 검사하며 Origin 헤더가 없는 일반 MCP 클라이언트도 접속할 수 있습니다.

`npm test`는 TypeScript 빌드와 로컬 모의 서버 테스트를 실행합니다. `npm run test:live`는 임시 로컬 게이트웨이를 띄워 두 실제 서버의 도구 목록을 읽고, 개인 OC 없이 양쪽에서 관세법을 한 건씩 검색해 결과와 출처를 검사합니다. 인터넷 연결이 필요하며 외부 서비스 변경이나 장애에 따라 실패할 수 있습니다.

GitHub Actions는 푸시와 PR에서 Node.js 22·24 테스트 및 컨테이너 상태 검사를 실행합니다. main 푸시와 수동 실행에는 실제 서버 테스트도 포함됩니다. 자체 작성 코드는 [MIT 라이선스](LICENSE)로 제공합니다. 제3자 코드 및 데이터 이용 조건은 [NOTICE](NOTICE)를 참고하세요.
