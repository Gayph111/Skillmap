import { ru } from "./ru";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { primitiveNames, type LearningComponent, type Decision } from "./types";
import { aiWithFallback } from "./ai";
export const componentSchema = z
  .object({
    type: z.enum(primitiveNames),
    title: z.string().min(1).max(120),
    instructions: z.string().min(1).max(1500),
    items: z
      .array(
        z
          .object({ label: z.string().max(200), value: z.string().max(700) })
          .strict(),
      )
      .min(1)
      .max(16),
    parameters: z
      .object({
        x: z.number().min(-10).max(10),
        y: z.number().min(-10).max(10),
        speed: z.number().min(0.1).max(10),
      })
      .strict(),
    question: z.string().max(500).optional(),
    answer: z.string().max(300).optional(),
  })
  .strict();
export function validateComponent(input: unknown) {
  const c = componentSchema.parse(input);
  const serialized = JSON.stringify(c);
  if (
    /<\s*script|javascript:|onerror\s*=|process\.env|require\s*\(|https?:\/\//i.test(
      serialized,
    )
  )
    throw Error(
      "Security validation rejected executable content or external resources.",
    );
  return c;
}
export function bindNumericCheck(
  config: LearningComponent,
  exercise?: { kind?: string; prompt: string; answer: any },
) {
  if (
    exercise?.kind !== "number" ||
    !Number.isFinite(Number(exercise.answer)) ||
    exercise.prompt.length > 500
  )
    return config;
  return validateComponent({
    ...config,
    question: exercise.prompt,
    answer: String(Number(exercise.answer)),
  });
}
export function primitiveFor(topic: string, action: string) {
  if (action === "Reverse Question") return "FillBlank";
  if (action === "Spaced Repetition") return "Flashcards";
  if (action === "Challenge") return "Quiz";
  if (/vector|вектор|coord|координ/.test(topic.toLowerCase()))
    return "VectorPlayground";
  if (/loop|sort|цикл|сорт/.test(topic.toLowerCase())) return "StepVisualizer";
  if (/fraction|дроб/.test(topic.toLowerCase())) return "FormulaPlayground";
  if (/english|condition|language|speech/.test(topic.toLowerCase()))
    return "OrderingGame";
  if (/variable|type|перемен/.test(topic.toLowerCase()))
    return "InteractiveTable";
  if (/physic|motion|движ|физ/.test(topic.toLowerCase()))
    return "SimulationControls";
  return "ConceptCards";
}
export function instructionsFor(type: LearningComponent["type"]): string {
  const instructions: Record<LearningComponent["type"], string> = {
    Quiz: "Выберите ответ и объясните правило, на котором он основан.",
    Flashcards:
      "Вспомните ответ до открытия карточки. Пройдите все карточки и проверьте себя снова.",
    MatchingGame: "Найдите объяснение для каждого понятия и проверьте пары.",
    OrderingGame: "Расположите шаги по порядку и объясните последовательность.",
    Timeline: "Изучите последовательность и связь между событиями.",
    Diagram: "Изучите связи и объясните одну из них своими словами.",
    Graph:
      "Измените исходные данные и сначала предположите, как изменится график.",
    CoordinatePlane: "Перемещайте точку и наблюдайте, как меняются координаты.",
    VectorPlayground:
      "Перемещайте точку или ползунки. Сначала предположите длину вектора, затем проверьте.",
    CodeEditor: "Измените пример, предположите результат и сравните с выводом.",
    CodeExecutionResult:
      "Посмотрите на результат и определите, какая команда его получила.",
    DragDrop: "Расставьте элементы по порядку и проверьте решение.",
    InteractiveTable:
      "Сравните строки и объясните связь между понятиями и результатами.",
    SimulationControls:
      "Меняйте по одному параметру и сначала предположите результат.",
    MemoryGame:
      "Найдите пары и вспомните связь перед открытием следующей карточки.",
    FillBlank: "Вспомните пропущенное понятие и введите ответ.",
    ConceptCards:
      "Изучите понятия и объяснения, затем проверьте себя самостоятельно.",
    StepVisualizer:
      "Пройдите итерации по шагам и сначала предполагайте следующее значение.",
    Comparison: "Сравните примеры и объясните ключевое различие.",
    FormulaPlayground:
      "Измените значения и сначала предположите, как изменится результат.",
  };
  return instructions[type];
}
export function componentFor(
  topic: string,
  decision: Decision,
  lesson?: { content: string },
  exercise?: {
    prompt: string;
    answer: any;
    options?: string[];
    explanation: string;
  },
): LearningComponent {
  const type = primitiveFor(topic, decision.action);
  const items =
    type === "InteractiveTable"
      ? [
          {
            label: "minutes = 20",
            value: "Под именем minutes хранится число 20.",
          },
          {
            label: "minutes = minutes + 5",
            value: "Выражение справа даёт 25. Новое значение заменяет 20.",
          },
          {
            label: "print(minutes)",
            value:
              "На экран выводится 25. Вывод не меняет сохранённое значение.",
          },
        ]
      : type === "VectorPlayground"
        ? [
            {
              label: "Горизонтальная составляющая",
              value: "x задаёт перемещение по горизонтали.",
            },
            {
              label: "Вертикальная составляющая",
              value: "y задаёт перемещение по вертикали.",
            },
            {
              label: "Длина",
              value: "Длина вектора равна √(x² + y²).",
            },
          ]
        : type === "StepVisualizer"
          ? [
              { label: "Начало: total = 0", value: "0" },
              { label: "Шаг 1: добавить 10", value: "10" },
              { label: "Шаг 2: добавить 10", value: "20" },
              { label: "Шаг 3: добавить 10", value: "30" },
              { label: "Шаг 4: добавить 10", value: "40" },
            ]
          : type === "FormulaPlayground"
            ? [
                {
                  label: "Числитель",
                  value: "Сколько равных частей выбрано.",
                },
                {
                  label: "Знаменатель",
                  value: "Сколько равных частей образуют целое.",
                },
              ]
            : [
                {
                  label: "Главное понятие",
                  value:
                    lesson?.content
                      .replace(/[#`*]/g, "")
                      .split("\n")
                      .filter(Boolean)
                      .slice(1, 3)
                      .join(" ")
                      .slice(0, 650) ||
                    `Разберите ${topic}: определение, небольшой пример и предположение о результате.`,
                },
                {
                  label: "Проверьте понимание",
                  value:
                    exercise?.explanation ||
                    "Предположите результат, объясните почему и сравните с правилом.",
                },
                {
                  label: "Объясните своими словами",
                  value:
                    "Приведите новый пример: что меняется, а что остаётся прежним?",
                },
              ];
  return {
    type,
    title: `Другой способ разобраться: ${topic}`,
    instructions:
      type === "VectorPlayground"
        ? "Перемещайте точку или ползунки. Сначала предположите длину вектора, затем проверьте."
        : type === "StepVisualizer"
          ? "Пройдите итерации по шагам и сначала предполагайте следующее значение."
          : "Изучите карточки, затем проверьте себя самостоятельно.",
    items,
    parameters: { x: 3, y: 4, speed: 1 },
    question: exercise?.prompt || "Объясните основное понятие своими словами.",
    answer:
      typeof exercise?.answer === "string"
        ? exercise.answer
        : exercise?.answer !== undefined
          ? JSON.stringify(exercise.answer)
          : "example",
  };
}
export async function generateComponent(
  topic: string,
  decision: Decision,
  lesson?: any,
  exercise?: any,
  learningConsistency?: unknown,
) {
  const fallback = componentFor(topic, decision, lesson, exercise);
  const result = await aiWithFallback(
    "code",
    {
      topic,
      decision,
      lesson: lesson?.content,
      learningConsistency,
      exercise,
      primitives: primitiveNames,
      schema:
        "{type,title,instructions,items:[{label,value}],parameters:{x:-10..10,y:-10..10,speed:0.1..10},question?,answer?}",
      fallback,
    },
    true,
  );
  let config: LearningComponent,
    repaired = false;
  try {
    config = validateComponent(JSON.parse(result.content));
  } catch {
    config = validateComponent(fallback);
    repaired = true;
  }
  config = bindNumericCheck(config, exercise);
  let pedagogicalReview = "local";
  if (result.provider === "live" || result.provider === "codex") {
    try {
      const review = await aiWithFallback(
        "review",
        { topic, config, lesson: lesson?.content, learningConsistency },
        true,
      );
      const parsed = z
        .object({ approved: z.boolean(), reason: z.string() })
        .parse(JSON.parse(review.content));
      pedagogicalReview = parsed.reason;
      if (!parsed.approved) {
        config = validateComponent(fallback);
        repaired = true;
      }
    } catch {
      config = validateComponent(fallback);
      repaired = true;
    }
  }
  const html = renderSandbox(config);
  if (!html.includes("<main") || html.length > 90000)
    throw Error("Structural render validation failed.");
  return {
    config,
    validation: {
      static: "passed",
      security: "passed",
      render: "structural render passed; browser handshake required",
      didaptReview: pedagogicalReview,
      repaired,
      provider: result.provider,
      primitiveReused: true,
    },
    html,
  };
}
export function renderSandbox(input: unknown) {
  const config = validateComponent(input);
  const nonce = randomBytes(16).toString("base64");
  const data = JSON.stringify(config)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e");
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'none'; img-src data:; form-action 'none'; base-uri 'none'"><style>body{font:15px/1.55 system-ui;margin:0;padding:22px;color:#234135;background:#f3f8ee}h2{font-size:20px;margin:0 0 10px;letter-spacing:-.5px}p{margin:10px 0}button{font:inherit;cursor:pointer;border:1px solid #cddcc4;border-radius:8px;padding:8px 12px;background:white;color:#234135;margin:5px}input,textarea,select{font:inherit;box-sizing:border-box;width:100%;padding:10px;border:1px solid #cddcc4;border-radius:8px;background:white;color:#234135;margin:5px 0}input[type=range]{padding:0}label{display:block;font-size:14px}canvas{max-width:100%;background:white;border-radius:12px;touch-action:none}details,.card{background:white;border:1px solid #dbe6d4;border-radius:9px;padding:12px;margin:10px 0}summary{cursor:pointer;font-weight:600}.result{font-weight:600;background:#e1edce;border-radius:8px;padding:10px;margin-top:12px;white-space:pre-wrap}.bar{height:22px;background:#96c76b;border-radius:4px;margin:8px 0}table{width:100%;border-collapse:collapse}td,th{text-align:left;border-bottom:1px solid #d5e1d0;padding:10px}code,pre{white-space:pre-wrap}small{color:#678058}.controls{display:flex;flex-wrap:wrap}</style></head><body><main id="root"></main><script nonce="${nonce}">const c=${data};const root=document.getElementById('root');function el(tag,text,parent=root){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;parent.appendChild(n);return n}function button(text,fn,p=root){const b=el('button',text,p);b.type='button';b.onclick=fn;return b}function output(text){let out=document.getElementById('out');if(!out){out=el('div','');out.className='result';out.id='out'}out.textContent=text;return out}el('small','УЧЕБНОЕ УПРАЖНЕНИЕ · '+${JSON.stringify(ru(config.type))});el('h2',c.title);el('p',c.instructions);
if(['VectorPlayground','CoordinatePlane','Graph','Diagram'].includes(c.type)){const canvas=el('canvas');canvas.width=440;canvas.height=250;const ctx=canvas.getContext('2d');let x=c.parameters.x,y=c.parameters.y;const controls=el('div');const inputs=[];['X','Y'].forEach((name,i)=>{const l=el('label',name,controls);const slider=el('input',undefined,l);slider.type='range';slider.min='-10';slider.max='10';slider.step='.5';slider.value=String(i?y:x);slider.oninput=()=>{if(i)y=+slider.value;else x=+slider.value;draw()};inputs.push(slider)});function draw(){ctx.clearRect(0,0,440,250);ctx.strokeStyle='#e0e9db';for(let i=0;i<440;i+=20){ctx.beginPath();ctx.moveTo(i,0);ctx.lineTo(i,250);ctx.stroke()}for(let i=5;i<250;i+=20){ctx.beginPath();ctx.moveTo(0,i);ctx.lineTo(440,i);ctx.stroke()}ctx.strokeStyle='#adc3a2';ctx.beginPath();ctx.moveTo(220,0);ctx.lineTo(220,250);ctx.moveTo(0,125);ctx.lineTo(440,125);ctx.stroke();ctx.strokeStyle='#234135';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(220,125);ctx.lineTo(220+x*10,125-y*10);ctx.stroke();ctx.fillStyle='#7fb647';ctx.beginPath();ctx.arc(220+x*10,125-y*10,7,0,Math.PI*2);ctx.fill();ctx.lineWidth=1;output('x = '+x+'   y = '+y+'   длина = '+Math.hypot(x,y).toFixed(2))}canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);move(e)};canvas.onpointermove=e=>{if(e.buttons)move(e)};function move(e){const r=canvas.getBoundingClientRect();x=Math.max(-10,Math.min(10,Math.round(((e.clientX-r.left)*440/r.width-220)/5)/2));y=Math.max(-10,Math.min(10,Math.round((125-(e.clientY-r.top)*250/r.height)/5)/2));inputs[0].value=x;inputs[1].value=y;draw()}draw()}
else if(['StepVisualizer','Timeline'].includes(c.type)){let index=0;const box=el('div');box.className='card';function step(){box.textContent=c.items[index].label+' → '+c.items[index].value;output('Шаг '+(index+1)+' из '+c.items.length)}button('Назад',()=>{index=Math.max(0,index-1);step()});button('Следующий шаг',()=>{index=Math.min(c.items.length-1,index+1);step()});step()}
else if(['SimulationControls','FormulaPlayground'].includes(c.type)){const l=el('label',c.type==='FormulaPlayground'?'Числитель / selected parts':'Скорость (единиц в секунду)');const slider=el('input',undefined,l);slider.type='range';slider.min='0';slider.max='10';slider.value='3';const bar=el('div');bar.className='bar';function draw(){bar.style.width=(+slider.value*10)+'%';output(c.type==='FormulaPlayground'?slider.value+'/10 = '+(+slider.value/10).toFixed(1):'Расстояние за 5 секунд = '+(+slider.value*5)+' ед.')}slider.oninput=draw;draw()}
else if(['OrderingGame','DragDrop'].includes(c.type)){let values=c.items.map(x=>x.label).reverse();const list=el('div');function draw(){list.replaceChildren();values.forEach((v,i)=>{const row=el('div',v,list);row.className='card';row.draggable=true;row.ondragstart=e=>e.dataTransfer.setData('text/plain',String(i));row.ondragover=e=>e.preventDefault();row.ondrop=e=>{e.preventDefault();const from=+e.dataTransfer.getData('text/plain');if(Number.isInteger(from)&&from>=0&&from<values.length){const t=values[from];values.splice(from,1);values.splice(i,0,t);draw()}};button('Выше',()=>{if(i>0)[values[i-1],values[i]]=[values[i],values[i-1]];draw()},row)})}draw();button('Проверить порядок',()=>output(values.every((v,i)=>v===c.items[i].label)?'Верный порядок. Объясните, почему он важен.':'Попробуйте снова: проверьте связь между шагами.'))}
else if(c.type==='MatchingGame'){const selects=[];c.items.forEach(item=>{const row=el('div');row.className='card';el('label',item.label,row);const select=el('select',undefined,row);el('option','Выберите значение',select).value='';[...c.items].reverse().forEach(v=>el('option',v.value,select));selects.push(select)});button('Проверить пары',()=>{const count=selects.filter((s,i)=>s.value===c.items[i].value).length;output(count+' из '+c.items.length+' пар найдено. '+(count===c.items.length?'Теперь объясните каждую пару без вариантов.':'Сравните значения и попробуйте снова.'))})}
else if(c.type==='MemoryGame'){const pairs=c.items.slice(0,6);const deck=pairs.flatMap((p,i)=>[{id:i,text:p.label},{id:i,text:p.value}]).sort(()=>Math.random()-.5);const grid=el('div');grid.style.display='grid';grid.style.gridTemplateColumns='1fr 1fr 1fr';let open=[],matched=0,locked=false;deck.forEach((card,i)=>{const b=button('Открыть',()=>{if(locked||b.disabled||open.some(x=>x.i===i))return;b.textContent=card.text;open.push({i,b,id:card.id});if(open.length===2){locked=true;const chosen=open;setTimeout(()=>{if(chosen[0].id===chosen[1].id){chosen.forEach(x=>x.b.disabled=true);matched++;output(matched+' из '+pairs.length+' пар вспомнили.')}else chosen.forEach(x=>x.b.textContent='Открыть');open=[];locked=false},800)}},grid);b.style.minHeight='80px';b.style.fontSize='12px'});output('Найдите для каждого понятия подходящее значение.')}
else if(c.type==='Flashcards'){let index=0,revealed=false;const box=el('div');box.className='card';function draw(){box.textContent=revealed?c.items[index].value:c.items[index].label;output('Карточка '+(index+1)+' из '+c.items.length+' · Вспомните ответ до открытия.')}button('Открыть / скрыть',()=>{revealed=!revealed;draw()});button('Следующая карточка',()=>{index=(index+1)%c.items.length;revealed=false;draw()});draw()}else if(['InteractiveTable','Comparison','CodeExecutionResult'].includes(c.type)){const t=el('table');c.items.forEach(item=>{const tr=el('tr',undefined,t);el('th',item.label,tr);el('td',item.value,tr)})}
else if(c.type==='CodeEditor'){const input=el('textarea');input.rows=5;input.value='print(2 + 3)';button('Выполнить пример',()=>{const match=input.value.trim().match(/^print\\(\\s*(-?\\d+)\\s*([+*-])\\s*(-?\\d+)\\s*\\)$/);if(!match){output('Здесь поддерживается print с двумя числами и операциями +, −, *. Для полной программы нужна среда Python.');return}const a=+match[1],b=+match[3];output(String(match[2]==='+'?a+b:match[2]==='-'?a-b:a*b))})}
else if(['Quiz','FillBlank'].includes(c.type)){el('p',c.question||'Объясните понятие своими словами.');const inp=el('input');inp.setAttribute('aria-label','Ваш ответ');button('Проверить',()=>output(inp.value.trim().toLowerCase()===(c.answer||'').trim().toLowerCase()?'Верно. Попробуйте новый пример.':'Сравните ответ с правилом и попробуйте снова.'))}
else {c.items.forEach(item=>{const d=el('details');el('summary',item.label,d);el('p',item.value,d)})}
if(!['Quiz','FillBlank'].includes(c.type)&&c.question){el('p','Самостоятельная проверка: '+c.question);const answer=el('input');answer.setAttribute('aria-label','Ответ для проверки');button('Проверить ответ',()=>output(answer.value.trim().toLowerCase()===(c.answer||'').trim().toLowerCase()?'Верно. Примените правило в новом примере.':'Повторите правило и попробуйте конкретный пример.'))}window.parent.postMessage({source:'skillmap-sandbox',type:'ready'},'*');window.addEventListener('error',()=>window.parent.postMessage({source:'skillmap-sandbox',type:'error'},'*'));</script></body></html>`;
}
