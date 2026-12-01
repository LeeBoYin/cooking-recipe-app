// 帳號列上的 email：只露出第一個字
export function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  if (!name || !domain) return email;
  return `${Array.from(name)[0]}•••@${domain}`;
}
