import { useEffect, useRef } from "react";
import "../extension/pronunciation.js";
export default function Pronunciation({ term }) {
  const ref = useRef(null);
  useEffect(() => globalThis.TermFlashSpeech.mount(ref.current, term), [term]);
  return <div ref={ref} />;
}
