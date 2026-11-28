# 통합 한국 법령 MCP 게이트웨이

TypeScript와 MCP SDK v2의 Express 어댑터로 법제처 공식 OPEN LAW MCP 및 커뮤니티 Korean Law MCP의 도구를 한 곳에서 조회하고 호출합니다. 기본 HTTP 모드에서는 공식 도구를 익명으로 사용할 수 있습니다.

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
| `TOOL_CACHE_TTL_MS`, `CACHE_HMAC_SECRET` | 기본 30분. 비밀값을 생략하면 프로세스마다 무작위 값을 생성합니다. |
| `OPEN_LAW_URL`, `KOREAN_LAW_URL` | 각각 `https://www.law.go.kr/lawmcp`, `https://mcp.gomdori.app/law`. 커뮤니티 주소의 운영자는 전달한 OC를 받습니다. |

Docker로 로컬 실행할 때는 다음 명령을 사용합니다. 공개 주소로 운영하는 경우 허용 호스트와 브라우저 Origin을 실제 호스트 이름으로 지정하고 프록시의 키·URL 로깅 정책을 확인하세요.

```sh
docker build -t law-gateway .
docker run --rm -p 127.0.0.1:8080:8080 law-gateway
```

## 검증

다중 인스턴스에서는 각 인스턴스가 독립적으로 요청을 집계합니다. 서비스 전체 또는 사용자별 한도가 필요하면 앞단에서 설정하세요. 운영 프록시에서는 원본 요청 URL, 인증 헤더, 요청 본문을 접근 로그에 기록하지 않도록 설정하고 테스트용 값으로 로그를 확인하세요. Host와 Origin은 호스트 이름 단위로 검사하며 Origin 헤더가 없는 일반 MCP 클라이언트도 접속할 수 있습니다.

`npm test`는 TypeScript 빌드와 로컬 모의 서버 테스트를 실행합니다. `npm run test:live`는 임시 로컬 게이트웨이를 띄워 두 실제 서버의 도구 목록을 읽고, 개인 OC 없이 양쪽에서 관세법을 한 건씩 검색해 결과와 출처를 검사합니다. 인터넷 연결이 필요하며 외부 서비스 변경이나 장애에 따라 실패할 수 있습니다.

GitHub Actions는 푸시와 PR에서 Node.js 22·24 테스트 및 컨테이너 상태 검사를 실행합니다. main 푸시와 수동 실행에는 실제 서버 테스트도 포함됩니다. 자체 작성 코드는 [MIT 라이선스](LICENSE)로 제공합니다. 제3자 코드 및 데이터 이용 조건은 [NOTICE](NOTICE)를 참고하세요.
