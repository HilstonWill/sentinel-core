// Formato mínimo para los mensajes del agente: *negrita* / **negrita** y saltos de línea. Sin HTML.
export function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((line, i) => (
        <span key={i} className="line">
          {line.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*)/g).map((part, j) =>
            /^\*\*?[^*]+\*?\*$/.test(part) ? <strong key={j}>{part.replace(/^\*+|\*+$/g, "")}</strong> : part,
          )}
        </span>
      ))}
    </>
  );
}
