export function isWechatImage(url: string) {
  return /^https?:\/\/(?:[\w-]+\.)*(?:qpic|qlogo)\.cn\//i.test(url)
}
