import type { InteractiveSource } from "./interactive-contract";
export function demoInteractive(input: any): InteractiveSource {
  const quote = String(input.lesson.content).trim().slice(0, 180),
    title = String(input.lesson.title).slice(0, 100);
  return {
    title,
    objective: "Разобраться с правилом урока и применить его самостоятельно.",
    instructions:
      "Выберите карточку и проверьте объяснение. Затем ответьте на отдельный вопрос.",
    html: '<section><h3>Откройте правило</h3><button id="reveal" data-action="reveal">Показать опору</button><output id="feedback"></output></section>',
    css: "section{padding:16px;border:1px solid #b5cbbb;border-radius:14px}button{padding:12px;background:#d6edbd;border:0;border-radius:10px}output{display:block;margin-top:12px}",
    javascript:
      'function update(event,state){if(event.action==="reveal")state.open=true;return {state:state,patches:[{id:"feedback",text:state.open?state.rule:"Вспомните правило до открытия."}]};}',
    initialState: JSON.stringify({ open: false, rule: quote }),
    check: {
      kind: "choice",
      prompt: "Какое утверждение соответствует материалу «" + title + "»?",
      options: [quote, "У этой темы нет правил и примеров."],
      answer: quote,
      explanation: quote,
      sourceQuote: quote,
      calculation: null,
    },
  };
}
