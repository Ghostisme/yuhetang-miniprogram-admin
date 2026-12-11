export type ServiceReplyRule = {
  id: string
  name: string
  enabled: boolean
  kind: 'KEYWORD' | 'MENU'
  match: 'EXACT' | 'CONTAINS'
  keywords: string[]
  content: string
}

// These are editable drafts for the current, not-yet-open online booking flow.
// They do not identify nationality or change the saved reply configuration.
export const BOOKING_REPLY_PRESETS: readonly ServiceReplyRule[] = [
  {
    id: 'booking-en-pending-v1',
    name: '预约咨询 · English',
    enabled: true,
    kind: 'KEYWORD',
    match: 'CONTAINS',
    keywords: ['booking', 'reservation', 'appointment', 'reschedule', 'rebook', 'book a', 'book an', 'book for', 'book with', 'to book', 'can i book', 'cancel my', 'cancel the', 'available time', 'available slot'],
    content: 'Thank you for contacting YU Health.\nOnline booking is not available yet. For a new booking, rescheduling or cancellation, please contact your preferred store directly and let the staff know your preferred date, time and number of guests.\nSending a message here does not confirm, change or cancel a booking. Please wait for confirmation from the store.',
  },
  {
    id: 'booking-ja-pending-v1',
    name: '预约咨询 · 日本語',
    enabled: true,
    kind: 'KEYWORD',
    match: 'CONTAINS',
    keywords: ['予約', 'よやく', 'ヨヤク', 'キャンセル', '日時変更', '空き状況', '空き時間', '空いていますか', '空いてますか'],
    content: 'YU Health（裕和堂）へのお問い合わせありがとうございます。\nオンライン予約は現在ご利用いただけません。ご予約・日時変更・キャンセルをご希望の場合は、ご利用店舗へ直接ご連絡いただき、希望日時と人数をお伝えください。\nこのメッセージだけでは予約・変更・キャンセルは確定しません。店舗からの確認をお待ちください。',
  },
]

const keywordKey = (word: string) => word.normalize('NFKC').trim().toLowerCase()

/** Append only; preserve edited/disabled rules and never partially fill the limit. */
export function planBookingReplyPresets(rules: readonly Pick<ServiceReplyRule, 'id' | 'kind' | 'keywords'>[]) {
  const ids = new Set(rules.map(rule => rule.id))
  const words = new Set(rules.filter(rule => rule.kind === 'KEYWORD').flatMap(rule => rule.keywords.map(keywordKey)))
  const missing: ServiceReplyRule[] = [], skipped: string[] = []
  for (const preset of BOOKING_REPLY_PRESETS) {
    if (ids.has(preset.id) || preset.keywords.some(word => words.has(keywordKey(word)))) skipped.push(preset.name)
    else missing.push(structuredClone(preset))
  }
  const exceedsLimit = rules.length + missing.length > 50
  return {additions: exceedsLimit ? [] : missing, skipped, exceedsLimit, requiredSlots: missing.length}
}
