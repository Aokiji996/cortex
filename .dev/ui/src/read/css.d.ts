// A stylesheet a Read view takes in as text (`with { type: 'text' }`), set on the page by read/style.ts.
declare module '*.css' {
  const text: string;
  export default text;
}
