// Vite の `?url` の import(ort-files.ts)。キオスクの型検査では vite/client の宣言を使う
declare module "*?url" {
  const url: string;
  export default url;
}
