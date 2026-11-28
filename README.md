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

## 교통사고 공개 판례 조사

MCP 프롬프트를 지원하는 클라이언트에서 `traffic_accident_investigation`을 선택합니다. 클라이언트는 프롬프트 절차에 따라 기존 도구를 호출하고, 결과를 판례 비교표와 입증사항·추가 조사사항으로 정리합니다. 게이트웨이 자체에는 모델 호출이나 판결문 수집 작업이 없습니다. 프롬프트가 없는 클라이언트에서는 아래 순서로 도구를 호출할 수 있습니다. 실제 노출 이름은 `tools/list`에서 확인합니다.

| 조사 단계 | 기존 도구 |
|---|---|
| 사고유형·형사 쟁점별 판례 | `search_decisions`의 `domain="precedent"`, `options.search="both"`, `includeText=true`, `detailLimit=3`. 목록과 축약 상세를 한 번에 가져옵니다. |
| 개별 판결 원문 | 상세가 부족한 판례만 `get_decision_text`의 `full=true`로 조회합니다. 법원 인정 사실·판시사항·판단 이유는 원문 구획과 출처를 연결합니다. |
| 사고일과 현행 비교 | `legal_analysis`의 `applicable_law`로 시행 버전·조문·부칙을 확인합니다. 차이가 있고 본문 대조가 필요하면 `legal_research`의 `amendment_track` + `time_travel`을 사용합니다. |
| 검색 보완 | `legal_research`의 `full_research`로 법령·판례·해석례를 조사합니다. 복합 법령 필터는 `discover_tools`로 확인한 `execute_tool(tool_name="advanced_search", params=…)`를 사용합니다. |
| 인용 확인 | `legal_analysis`의 `verify_citations`는 공개 인용의 실존 여부, `cite_check`는 수록 범위에서 후속 인용과 변경 신호를 확인합니다. |

표에는 사건번호, 선고일, 출처, 원문 확인 상태, 인정 사실, 쟁점, 판단 이유를 표시합니다. 입증사항과 추가 조사사항은 별도 AI 분석에 둡니다. 외부 도구에는 일반화한 사고유형, 공개 법령·판례 식별자, 법령 조회 기준일만 전달합니다. 실제 사건 기록, 경찰 내부자료와 개인 식별정보는 조사 요청에 포함하지 않습니다.

공식 `search_precedent`가 명시적으로 0건을 반환하면 `no_results`와 원래 목록을 반환합니다. 빈 업스트림 응답이나 도구·요청 실패는 `isError`로 표시합니다. 조회 결과에는 출처와 인용 기준을 붙입니다. 원문이나 인용을 확인할 수 없으면 미확인으로 표시합니다. 판결문과 질의는 메모리 캐시에도 저장하지 않습니다. 공개 조회라도 자유 입력 및 인증별 응답 범위가 섞일 수 있어 TTL 캐시는 호출을 병합하는 기존 도구 목록 캐시만 사용합니다.

### ChatGPT 교통사고조사 프로젝트 지침

OpenAI의 [커스텀 MCP 서버 문서](https://developers.openai.com/api/docs/guides/custom-mcp-server)는 도구 검색·사용을 설명합니다. 연결된 통합 플러그인에서는 기존 도구를 확인했으며, ChatGPT에서 `prompts/list`·`prompts/get`을 통해 이 프롬프트를 노출하거나 사용하는 동작은 확인하지 못했습니다. 아래 문장을 프로젝트 지침에 붙여 넣어 기존 도구로 같은 절차를 따를 수 있습니다.

> 통합 한국 법령 MCP의 `search_decisions`(precedent, 제목·본문) 또는 `search_precedent`로 일반화한 사고유형과 형사 쟁점을 검색한다. 필요한 공개 판결만 원문을 열어 사건번호·선고일·출처·원문 확인 상태·인정 사실·쟁점·판단 이유를 표로 작성한다. `legal_analysis`의 `applicable_law`로 사고일 시행 조문과 현행을 확인하고, 입증사항·추가 조사사항은 별도 AI 분석으로 정리한다. 검색 0건·조회 실패·미확인을 표시하고 응답에 없는 판례나 인용은 만들지 않는다. 실제 사건 기록, 경찰 내부자료, 개인 식별정보는 외부 도구에 보내지 않는다.

## 검증

다중 인스턴스에서는 각 인스턴스가 독립적으로 요청을 집계합니다. 서비스 전체 또는 사용자별 한도가 필요하면 앞단에서 설정하세요. 운영 프록시에서는 원본 요청 URL, 인증 헤더, 요청 본문을 접근 로그에 기록하지 않도록 설정하고 테스트용 값으로 로그를 확인하세요. Host와 Origin은 호스트 이름 단위로 검사하며 Origin 헤더가 없는 일반 MCP 클라이언트도 접속할 수 있습니다.

`npm test`는 TypeScript 빌드와 로컬 모의 서버 테스트를 실행합니다. `npm run test:live`는 임시 로컬 게이트웨이와 공개 Render `/mcp`를 각각 검사합니다. MCP 연결, `tools/list`, 도로교통법 제27조 원문, 교통사고처리특례법 위반 판례 검색을 검증하고 도구명·공개 입력·응답·출처를 출력합니다. 로컬 게이트웨이에서는 사고일 기준 법령도 확인합니다. 한 경로만 실행하려면 `npm run test:live -- --upstream-only` 또는 `npm run test:live -- --deployed-only`를 사용합니다.

MCP 연결 단계의 실패와 연결 후 `gateway_status` 또는 도구 호출에서 확인된 업스트림 실패를 구별해 보고합니다. 연결 실패만으로 Render 절전을 확정할 수 없습니다. 두 경로 모두 인터넷 연결이 필요합니다.

GitHub Actions의 `CI`는 푸시와 PR에서 Node.js 22·24 테스트 및 로컬 컨테이너 상태 검사를 실행합니다. 외부 연결이 필요한 `Live MCP checks`는 별도의 수동 워크플로입니다. `upstream`과 `deployed`는 독립적으로 실행되며 각 실패를 그대로 보고합니다. 자체 작성 코드는 [MIT 라이선스](LICENSE)로 제공합니다. 제3자 코드 및 데이터 이용 조건은 [NOTICE](NOTICE)를 참고하세요.

### 공식 판례 검색 재검증 (PR #2)

- 재현 명령은 `NODE_USE_ENV_PROXY=1 npm run test:live -- --upstream-only`입니다. `NODE_USE_ENV_PROXY=1`은 프록시가 설정된 Node.js 24 작업 환경에서 사용했습니다. 공개 입력은 `search_precedent`의 `{"query":"교통사고처리특례법위반","display":1}`입니다.
- 이전 실행에서는 로컬 MCP 연결과 목록 조회 이후 `search_precedent`에서 게이트웨이가 업스트림 요청 오류를 반환했습니다. 당시에는 업스트림 연결 단계와 실제 조회 POST가 같은 오류 문구를 사용해 어느 단계에서 실패했는지 확정할 수 없습니다.
- 재실행에서 공식 서버의 `initialize` 200, `notifications/initialized` 202, `tools/call` 200을 관측했습니다. 같은 로컬 게이트웨이에서 세 차례 연속 대법원 `2025도14445`가 반환됐고, 기본 업스트림 시간 제한으로 실행한 전체 업스트림 검사도 통과했습니다. 이전 실패는 재현되지 않았습니다. [법제처 판결문](https://www.law.go.kr/LSW/precInfoP.do?precSeq=625251)
- 요청 오류에는 업스트림 연결(`initialize` 및 초기화 알림), `tools/list`, `tools/call` 중 실패 단계와 확인된 POST HTTP 상태를 표시합니다. 모의 공식 서버의 `tools/call` 502로 오류 전파와 응답 본문 비노출을 검증했습니다. Render 주소의 직접 요청은 이 작업 환경에서 프록시 CONNECT 403으로 차단됐습니다.
