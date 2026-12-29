// Vite отдаёт файл строкой по import с ?raw
declare module '*.md?raw' {
  const text: string
  export default text
}
