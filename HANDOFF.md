# Codex 인계 메모 — Unified Korean Law MCP (1차 개발 중간본)

대상 공개 저장소: `zn0912-maker/unified-korean-law-mcp` (2026-11-28 저장소 생성 및 읽기/쓰기 권한 확인)

## 현재 확인된 상태

- TypeScript / Node.js 22 / MCP SDK v2 / Express 기반 HTTP + stdio 골격 구현.
- 업스트림: `https://www.law.go.kr/lawmcp` 및 `https://mcp.gomdori.app/law`.
- 공식 및 커뮤니티 MCP의 동적 도구 검색/노출, 이름 충돌 시 `klaw_` 접두사, 요청별 OC 분리, 출처 표기, 캐시 구현.
- `npm install && npm test` 수행: TypeScript 빌드 성공, 모의 서버 기반 테스트 7/7 통과.
- 두 업스트림에 대한 HTTP initialize 요청은 200 응답 확인. 완전한 실제 서버 연동 테스트는 실행 환경의 외부 요청 제한으로 미완료.
- `package.json`의 `private: true`는 의도적이며 npm 공개 배포는 후속 단계.

## 미완료 / 우선 검토

1. 실제 업스트림 `tools/list` / `tools/call` 통합 테스트, 오류 처리, SDK v2 호환성.
2. 배포용 README, LICENSE/NOTICE, Dockerfile, `.env.example`, CI, SECURITY 등 작성.
3. 비밀키가 쿼리스트링·액세스 로그에 남지 않는지 운영 환경 점검. `?oc`는 호환을 위한 선택 기능이며 `apikey` 헤더 우선.
4. Host/Origin 허용 목록 설정, 실제 Cloud Run 도메인, 익명 사용자의 비용·요청 제한 보강.
5. 자동 폴백은 아직 구현하지 않음. 법률적 검증 범위가 다른 도구로의 묵시적 대체는 금지.
6. GitHub CI 설정 및 실행, 배포 전 보안 검증.

## 검증 명령

```bash
npm ci
npm test
npm start
```

파일을 Codex 작업 저장소 최상단에 배치한 후 계속 작업할 것. 기존 별도 Python 시제품과 혼동하지 않도록 주의.
