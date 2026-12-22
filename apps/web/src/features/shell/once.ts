/** 只載入一次的東西：同時要的人等同一次，載好之後 get() 直接拿得到；失敗了下次會重試 */
export function once<T>(fetch: () => Promise<T>): { get: () => T | undefined; load: () => Promise<T> } {
  let value: T | undefined;
  let pending: Promise<T> | undefined;
  return {
    get: () => value,
    load: () =>
      (pending ??= fetch().then(
        (v) => (value = v),
        (e: unknown) => {
          pending = undefined;
          throw e;
        },
      )),
  };
}
