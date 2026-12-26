// Bun bundles these imports with the explicit "text" loader.
declare module "*.md" {
  const text: string;
  export default text;
}
declare module "*.svg" {
  const text: string;
  export default text;
}
declare module "*/mini.html" {
  const text: string;
  export default text;
}
declare module "*/picker.html" {
  const text: string;
  export default text;
}
declare module "*/chrome/worker.js" {
  const text: string;
  export default text;
}
