import { z } from "zod";
export const interactiveSchema = z
  .object({
    title: z.string().min(3).max(100),
    objective: z.string().min(10).max(350),
    instructions: z.string().min(10).max(700),
    html: z.string().min(20).max(16000),
    css: z.string().max(12000),
    javascript: z.string().min(30).max(16000),
    initialState: z.string().min(2).max(8000),
    check: z
      .object({
        kind: z.enum(["choice", "number", "text"]),
        prompt: z.string().min(12).max(1500),
        options: z.array(z.string().min(1).max(300)).max(6),
        answer: z.string().min(1).max(300),
        explanation: z.string().min(10).max(1200),
        sourceQuote: z.string().min(8).max(700),
        calculation: z.string().max(200).nullable(),
      })
      .strict(),
  })
  .strict();
export const interactiveStructureSchema = interactiveSchema.omit({ check: true });
export type InteractiveStructure = z.infer<typeof interactiveStructureSchema>;
export type InteractiveSource = z.infer<typeof interactiveSchema>;
export const interactiveReviewSchema = z
  .object({
    approved: z.boolean(),
    issues: z.array(z.string().min(3).max(500)).max(8),
  })
  .strict();
export const interactiveRuntime = "interactive-v1";
export const interactiveInstructions = `Create a genuinely topic-specific Russian educational mini-game, simulator or interactive widget with YOUR OWN HTML, CSS and JavaScript logic, not a reskinned fixed template. Ground every teaching fact in supplied lesson. Honor the requested mechanic when digitally possible. Give a clear short mission, meaningful feedback, reset and enough interaction to explore the concept. No forced x/y controls for unrelated subjects.
HTML is a fragment using ONLY section,div,p,h2,h3,h4,span,strong,em,small,button,label,input,select,option,output,ul,ol,li,table,thead,tbody,tr,th,td,svg,g,rect,circle,line,path,polyline,polygon,text. Attributes only id,class,type,value,min,max,step,placeholder,for,aria-label,role,data-action,data-value,draggable,disabled,viewBox,width,height,x,y,x1,y1,x2,y2,cx,cy,r,d,points,fill,stroke,stroke-width,text-anchor. No script/style/form/media/link tags, handlers, URLs, inline styles or external assets. IDs unique lowercase ASCII, max40 chars. Every interactive control needs data-action; its optional data-value becomes event.value; input/select use their own value. Drag/drop uses draggable=true and data-action on drop target; event.value is dragged card's data-value. Use real button controls as an accessible alternative. CSS may use IDs/classes, responsive @media, flex/grid, colors and geometry, but no imports, URLs, animations, fixed positioning or external fonts.
JavaScript MUST be exactly one synchronous function update(event,state){...}. It runs in a time-limited Worker with NO DOM, network, timers or browser APIs. No imports, eval, Function, constructors, prototypes or new expressions. Plain variables, arrays, objects, Math, comparisons, bounded loops and array methods are allowed. event={action,value,id}, initial action is init, reset is handled by the host. Return {state,patches:[{id,text?,value?,className?,disabled?,hidden?,attributes?:{...}}]}. Each patch targets an existing HTML id. text replaces textContent, never HTML. attributes may update only x,y,x1,y1,x2,y2,cx,cy,r,width,height,fill,stroke,d,points,aria-label. To change SVG text content use text. Keep state JSON serializable and small; initialState is a JSON STRING. Always return state and patches, including on init. No automatic timers. Changing values and buttons drive the game. Display all score and feedback INSIDE the game; game output does not award knowledge or XP.
check is ONE DIFFERENT independent question assessing the same objective after the game, never the exact original exercise or an answer already shown verbatim in the game. It is rendered and graded separately by the server, not your JavaScript. kind choice: 2-6 unique options, answer exactly one option, calculation=null. number: answer bare finite number and calculation literal arithmetic using only numbers,+,-,*,/,parentheses that evaluates to answer. text: one canonical short term with an unambiguous exact answer; no prose rubric. sourceQuote exact verbatim contiguous quote from supplied source supporting the rule; no ellipsis. Use a new example to check transfer when appropriate. No claims of expert approval, actual mastery or guaranteed learning.`;
