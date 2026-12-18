/// Files imported as text by the bundler (`?raw`): the scene kit and
/// three.js, inlined into the sandboxed scene frame.
declare module "*?raw" {
  const text: string;
  export default text;
}
