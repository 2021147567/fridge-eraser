/**
 * 서버 설정 확인용 (배포에는 영향 없음)
 */
function testAsk() {
  const recipes = askGemini(
    readRequest({
      targets: [{ name: '레몬', amount: 1.5, unit: '개', daysLeft: 2 }],
      fridge: [
        { name: '계란', amount: 6, unit: '개' },
        { name: '양파', amount: 2, unit: '개' },
        { name: '닭가슴살', amount: 200, unit: 'g' },
      ],
      count: 6,
    }),
  );
  console.log(JSON.stringify(recipes, null, 2));
}
