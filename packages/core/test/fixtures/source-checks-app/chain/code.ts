export function lastIsSum(code: string) {
  return /^\d{4}$/.test(code) && (+code[0] + +code[1] + +code[2]) % 10 === +code[3];
}
