export const TIMEZONE = 'Asia/Tokyo';
export function japanTime(now = new Date()) {
  const d = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return { date: d.toISOString().slice(0, 10), minute: d.getUTCHours() * 60 + d.getUTCMinutes(), weekday: d.getUTCDay() > 0 && d.getUTCDay() < 6 };
}
export function displayTime(now) {
  return new Intl.DateTimeFormat('ja-JP', { timeZone: TIMEZONE, dateStyle: 'short', timeStyle: 'medium' }).format(new Date(now)) + ' JST';
}
export const MORNING = 'おはようございます。今日の勤務状況をスタンプで教えてください。\n家：在宅 ／ 出：クライアント先 ／ 遅：遅刻';
export const ETA = ['15分以内', '30分以内', '30分以上', '未定'];
export const LABELS = { home: '在宅', client: 'クライアント先', late: '遅刻', leave: '退勤', unanswered: '未回答' };
