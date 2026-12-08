export const voiceBucket = 'daily-report-voice'
export const voiceMaxBytes = 3 * 1024 * 1024

export function voiceExtension(type) {
  return {
    'audio/mp4': 'm4a',
    'audio/webm': 'webm',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
  }[type?.split(';')[0].toLowerCase()] || null
}
