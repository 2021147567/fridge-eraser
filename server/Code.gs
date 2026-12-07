/**
 * 냉장고 지우개 AI 레시피 서버 (Google Apps Script)
 *
 * 하는 일
 *   앱이 곧 상할 재료와 냉장고 속 재료를 보내면, Gemini API에게 1인분 레시피 후보를 받아 돌려줍니다.
 *   AI는 레시피 후보만 만들어요. 재료를 기한 안에 다 쓰는 조합 고르기, 남는 양 배분, 차감은 앱이 계산합니다.
 *
 * API 키를 웹페이지에 노출하지 않기 위해, 키는 스크립트 속성에만 저장하고 앱은 이 웹 앱 주소만 호출합니다.
 * 
 * 스크립트 속성 (프로젝트 설정 → 스크립트 속성)
 *   GEMINI_API_KEY  (필수) Google AI Studio에서 발급한 API 키
 *   GEMINI_MODELS   (선택) 쓸 모델 코드를 쉼표로 나열 (예: gemini-3.8-flash,gemini-4-hydrogen)
 *                   비우면 아래 MODELS를 씁니다.
 */

// 앞에서부터 시도하고, 붐비거나(503) 한도를 넘거나(429) 없는 모델(404)이면 다음 모델로 넘기기
// 레시피 후보 몇 개를 JSON으로 받는 가벼운 작업이라, 덜 붐비고 빠른 Flash-Lite를 먼저 사용
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'];
const MAX_TARGETS = 3;
const MAX_FRIDGE = 40;

// 앱이 보내는 요청: { targets: [{name, amount, unit, daysLeft}], fridge: [{name, amount, unit}], count }
function doPost(e) {
  try {
    const req = readRequest(JSON.parse(e.postData.contents));
    const answer = askGemini(req);
    return json({ ok: true, recipes: fixNames(answer.recipes, req), notFood: answer.notFood });
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: String(err.message || err) });
  }
}

// 브라우저로 웹 앱 주소를 열었을 때 서버가 살아 있는지 확인
function doGet() {
  return json({ ok: true, message: '냉장고 지우개 레시피 서버가 동작 중이에요.' });
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

// 요청 값을 정리
function readRequest(body) {
  const item = (x) => ({
    name: String(x.name || '').slice(0, 20),
    amount: Number(x.amount) || 0,
    unit: String(x.unit || '개').slice(0, 4),
    daysLeft: Number(x.daysLeft) || 0,
  });
  const targets = (body.targets || []).slice(0, MAX_TARGETS).map(item).filter((t) => t.name);
  if (!targets.length) throw new Error('곧 상할 재료가 없어요');
  const fridge = (body.fridge || []).slice(0, MAX_FRIDGE).map(item).filter((t) => t.name);
  const count = Math.min(10, Math.max(4, Number(body.count) || 8));
  return { targets, fridge, count };
}

function buildPrompt(req) {
  // 이름과 양을 칸으로 나누기
  const row = (t) => `- ${t.name} | ${t.amount} | ${t.unit}`;
  const targets = req.targets.map((t) => `${row(t)} | ${t.daysLeft}일 안에`).join('\n');
  const fridge = req.fridge.length ? req.fridge.map(row).join('\n') : '- (없음)';
  return `너는 혼자 사는 사람의 냉장고 재료를 남김없이 쓰게 돕는 한국 가정식 요리사야.

[곧 상해서 다 써야 하는 재료] (이름 | 남은 양 | 단위 | 기한)
${targets}

[냉장고에 있는 다른 재료] (이름 | 남은 양 | 단위)
${fridge}

위 "곧 상할 재료"를 쓰는 1인분 레시피 ${req.count}개를 만들어줘.

규칙
1. 모든 레시피는 1인분이고, 혼자 사는 사람이 30분 안팎으로 만들 수 있는 쉬운 요리여야 해.
2. 각 레시피는 "곧 상할 재료" 중 하나 이상을 꼭 써야 해.
3. uses에는 냉장고 재료만 적어. uses의 키는 위 목록의 "이름" 칸 글자만 그대로 써. 양이나 단위를 붙이면 안 돼.
   (O) "레몬": 0.5   (X) "레몬 1.5개": 0.5
   목록에 없는 재료는 레시피 하나에 최대 1개까지만 uses에 넣을 수 있어 (사야 하는 재료).
4. 소금, 후추, 설탕, 간장, 식용유, 참기름, 다진 마늘, 고춧가루, 식초, 밥 같은 기본양념과 밥은 uses에 넣지 말고 steps에만 적어.
5. uses의 양은 숫자만 쓰고, 단위는 위 목록에 적힌 그 재료의 단위를 따라. (예: 레몬이 "개"면 0.5, 돼지고기가 "g"이면 120)
6. 레시피마다 곧 상할 재료를 쓰는 양을 다양하게 해서 (조금 쓰는 것, 많이 쓰는 것), 2~4개를 조합하면 기한 안에 남김없이 다 쓸 수 있게 해줘.
7. 음료, 드레싱, 소스처럼 한 끼가 아닌 것도 그 재료를 쓰기 좋다면 넣어도 돼.
8. 곧 상할 재료를 장식처럼 아주 조금(예: 0.1개)만 쓰는 레시피는 만들지 마. 그 재료가 맛의 중심이 되는 요리여야 해.
9. steps는 요리 초보도 따라 할 수 있게 3~6단계로 써. 각 단계는 한두 문장이고, 아래를 꼭 지켜.
   - 양념과 물은 "간장 1큰술", "물 200ml"처럼 양을 숫자로 적어. ("조금", "적당히" 금지)
   - 불 세기와 시간은 "중불에서 10분"처럼 적고, 다 됐는지 알 수 있는 기준도 적어. (예: "양파가 투명해질 때까지")
   - 재료를 써는 모양과 크기도 적어. (예: "두부는 2cm 크기로 깍둑썰기")
   - 문장에는 재료를 자연스러운 이름으로 써. 목록 이름이 줄임말이거나 오타면 바르게 고쳐서 써. (예: "소다짐육" → "다진 소고기", "도마도" → "토마토")
10. "곧 상할 재료" 중 먹을 수 있는 식재료로 볼 수 없는 이름(의미 없는 글자, 음식이 아닌 물건 등)은 레시피에 쓰지 말고 notFood에 이름 그대로 적어.
    오타로 보이는 이름(예: "토마도")은 맞는 재료로 이해해서 레시피를 만들되, uses의 키는 목록에 적힌 이름 그대로 써.

아래 JSON 형식으로만 답해. 다른 말은 쓰지 마.
{"recipes":[{"name":"레시피 이름","time":15,"uses":{"재료 이름":숫자},"steps":["1단계","2단계"]}],"notFood":[]}`;
}

// AI가 재료 이름에 양을 붙여 보내도("레몬 1.5개") 냉장고 재료 이름("레몬")으로 고치기
function fixNames(recipes, req) {
  const names = req.targets
    .concat(req.fridge)
    .map((t) => t.name)
    .sort((a, b) => b.length - a.length); // 긴 이름부터 맞추기 (예: "순두부"를 "두부"보다 먼저)
  return recipes.map((r) => {
    const uses = {};
    for (const [k, v] of Object.entries((r && r.uses) || {})) {
      const key = String(k).replace(/\s+/g, '');
      const name = names.find((n) => key === n.replace(/\s+/g, '')) ||
        names.find((n) => key.startsWith(n.replace(/\s+/g, ''))) || k;
      uses[name] = v;
    }
    return Object.assign({}, r, { uses });
  });
}

function askGemini(req) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('스크립트 속성에 GEMINI_API_KEY가 없어요');
  const custom = (props.getProperty('GEMINI_MODELS') || '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const models = custom.length ? custom : MODELS;
  const prompt = buildPrompt(req);

  let lastError = null;
  for (let i = 0; i < models.length; i++) {
    // 같은 모델을 다시 시도하면 앱의 기다리는 시간(1분)을 넘기기 쉬워서, 바로 다음 모델로 넘기기
    const res = callGemini(models[i], key, prompt);
    const code = res.getResponseCode();
    if (code === 200) return parseRecipes(res);
    lastError = new Error(
      `Gemini 오류 ${code} (${models[i]}): ${res.getContentText().slice(0, 300)}`,
    );
    console.warn(lastError.message);
  }
  throw lastError;
}

function callGemini(model, key, prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  return UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': key },
    payload: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.8 },
    }),
    muteHttpExceptions: true,
  });
}

// AI 답에서 레시피 목록과 식재료가 아닌 이름 꺼내기
function parseRecipes(res) {
  const data = JSON.parse(res.getContentText());
  const parts = (data.candidates && data.candidates[0] && data.candidates[0].content.parts) || [];
  const text = parts.map((p) => p.text || '').join('');
  // 혹시 ```json ... ``` 으로 감싸서 오면 벗겨내기
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('AI 답에서 JSON을 찾지 못했어요');
  const parsed = JSON.parse(text.slice(start, end + 1));
  return {
    recipes: (parsed.recipes || []).slice(0, 12),
    notFood: (parsed.notFood || []).map(String).slice(0, 3),
  };
}
