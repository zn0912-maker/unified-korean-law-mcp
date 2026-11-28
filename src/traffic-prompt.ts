import type { Catalog } from './router.js';

export function trafficInvestigationPrompt(catalog: Catalog): string {
  const community = new Map(
    [...catalog.routes.values()]
      .filter(route => route.source === 'community')
      .map(route => [route.originalName, route.publicTool.name]),
  );
  const tool = (name: string) => community.get(name) ?? `${name} (현재 사용 불가)`;
  const official = (name: string) => catalog.routes.get(name)?.source === 'official'
    ? name
    : `${name} (현재 사용 불가)`;
  const search = community.has('search_decisions')
    ? `${tool('search_decisions')}를 domain="precedent", options={search:"both",includeText:true,detailLimit:3}, display=3으로 호출한다. 필요하면 options의 court, fromDate, toDate로 선고 범위를 좁힌다.`
    : `${official('search_precedent')}를 full_text=true, display=3으로 호출한다. 필요하면 court, date_from, date_to로 범위를 좁힌다.`;

  return `교통사고 조사에 필요한 공개 법령·판례를 조사한다. 도구에는 일반화된 사고유형·법률 쟁점, 공개 식별자, 법령 조회 기준일만 전달한다. 경찰 내부자료, 실제 사건 기록, 개인 식별정보, 판결문 전체를 외부 도구 인자로 전송하지 않는다.

1. 사고유형(횡단보도 보행자, 교차로 우회전, 중앙선 침범 등)과 형사 쟁점(주의의무, 인과관계, 특례 적용, 사고 후 조치 등)을 정리한다. 유형과 쟁점에 맞는 공개 법률용어로 ${search} 사건번호나 판례 일련번호가 같은 결과는 한 번만 다룬다.
2. 판례 상세가 축약됐거나 판단 이유가 필요한 경우에만 ${tool('get_decision_text')}(domain="precedent", id=검색 결과의 일련번호, full=true)로 선택한 공개 판례를 조회한다. 공식 목록에서 시작했거나 상세가 여전히 잘렸으면 ${official('get_precedent')}(prec_id=검색 결과의 일련번호)를 사용하고, 다음_offset이 있을 때 필요한 부분만 이어 받는다. 긴 판결은 판시사항·주문·이유의 원문 구획별로 읽고 각 발췌에 사건번호와 구획, 법제처 원문 링크 또는 판례 일련번호를 유지한다. 공소사실, 당사자 주장, 법원이 인정한 사실을 구별한다.
3. ${tool('legal_analysis')}(mode="applicable_law", lawName=법령명, jo=조문, date=사고 발생일)에서 시행 버전·조문·부칙과 현행 변경 여부를 확인한다. 차이가 있고 상세 비교가 필요하면 ${tool('legal_research')}(task="amendment_track", scenario="time_travel", query=법령명, fromDate=사고일, toDate=현행 조회일)로 두 시점의 본문을 대조한다. 날짜는 YYYYMMDD를 사용한다. 대조 결과에 대상 조문이 없으면 ${tool('get_law_text')}에서 확인된 lawId와 jo로 현행 조문을 직접 조회한다. 사고일과 현행을 각각 확인하지 못하면 해당 칸을 미확인으로 표시한다. 각 조문의 시행일·MST 또는 출처 링크와 부칙 확인 결과를 기록한다.
4. 법령·판례·해석례를 폭넓게 조사할 때는 ${tool('legal_research')}(task="full_research", query=공개 쟁점)를 사용한다. 부처·시행일 등 법령 필터가 필요하면 ${tool('discover_tools')}(intent="advanced_search")에서 도구를 확인하고 ${tool('execute_tool')}(tool_name="advanced_search", params=검색조건)를 사용한다. 기존 결과가 필요한 범위를 충족하면 추가 조회를 생략한다.
5. 최종 인용은 ${tool('legal_analysis')}(mode="verify_citations", text=공개 법령 조문과 사건번호만)로 확인한다. 결론에 중요한 판례는 같은 도구의 cite_check로 후속 인용과 변경 신호를 확인한다. 확인 범위를 적고 후속 인용이 없다는 이유만으로 유효성을 확정하지 않는다.
6. 판례 비교표의 열은 사건번호, 법원·선고일, 원문 확인 상태(전문·축약·목록만·실패), 출처, 법원 인정 사실, 핵심 쟁점, 판단 이유로 구성한다. 원문에서 확인할 수 없는 사실·이유에는 '미확인'을 표시한다. 표 뒤에 사고일·현행 조문 비교를 두고, 별도 'AI 분석'에 입증사항과 추가 조사사항을 근거 판례별로 정리한다. 검색 결과 없음, 일부 상세 조회 실패, 인용 미확인, 도구 사용 불가를 명시한다. 도구에서 확인되지 않은 법령·판례·원문 링크를 생성하지 않는다.`;
}
