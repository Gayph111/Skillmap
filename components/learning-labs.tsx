"use client";
import { useState } from "react";
import { Beaker, Play, RotateCcw } from "lucide-react";
import { countAtoms, type LabKind } from "@/lib/learning-experience";

function Prediction({
  expected,
  onRun,
  unit = "",
  resetKey,
}: {
  expected: number | string;
  onRun: () => void;
  unit?: string;
  resetKey: string;
}) {
  return (
    <PredictionInput
      key={resetKey}
      expected={expected}
      onRun={onRun}
      unit={unit}
    />
  );
}
function PredictionInput({
  expected,
  onRun,
  unit,
}: {
  expected: number | string;
  onRun: () => void;
  unit: string;
}) {
  const [value, setValue] = useState("");
  const [checked, setChecked] = useState(false);
  const correct =
    typeof expected === "number"
      ? Math.abs(Number(value.replace(",", ".")) - expected) < 0.011
      : value.trim() === expected;
  return (
    <div className="lab-prediction">
      <label>
        Ваш прогноз {unit && `(${unit})`}
        <input
          aria-label="Прогноз для опыта"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setChecked(false);
          }}
          placeholder="Сначала предположите…"
        />
      </label>
      <button
        className="button forest"
        disabled={!value.trim()}
        onClick={() => {
          setChecked(true);
          onRun();
        }}
      >
        <Play size={16} /> Проверить на модели
      </button>
      {checked && (
        <p
          className={"lab-feedback " + (correct ? "correct" : "")}
          role="status"
        >
          {correct
            ? "Прогноз совпал! Объясните себе, почему."
            : `Получилось ${expected}${unit ? ` ${unit}` : ""}. Сравните с прогнозом и измените один параметр.`}
        </p>
      )}
    </div>
  );
}

function AtomsLab() {
  const [formula, setFormula] = useState("Ca(OH)₂"),
    [coefficient, setCoefficient] = useState(2),
    [visible, setVisible] = useState(false);
  const single = countAtoms(formula)!,
    counts = countAtoms(formula, coefficient)!;
  const expected = counts.O;
  const colors: Record<string, string> = {
    O: "#e18b72",
    H: "#84b8d9",
    Ca: "#b3a0db",
    C: "#b2bcb4",
    Al: "#c4ab73",
    S: "#e0c44d",
  };
  return (
    <section className="learning-lab atoms-lab">
      <div className="lab-heading">
        <span className="activity-icon">
          <Beaker size={20} />
        </span>
        <div>
          <small>ЛАБОРАТОРИЯ ФОРМУЛ</small>
          <h3>Соберите вещество и посчитайте атомы</h3>
        </div>
      </div>
      <p>
        Индекс относится к элементу или группе в скобках. Коэффициент перед
        формулой умножает всю запись.
      </p>
      <div className="experiment-controls">
        <label>
          Формула
          <select
            value={formula}
            onChange={(e) => {
              setFormula(e.target.value);
              setVisible(false);
            }}
          >
            {["H₂O", "CO₂", "Ca(OH)₂", "Al₂(SO₄)₃"].map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <label>
          Коэффициент <strong>{coefficient}</strong>
          <input
            aria-label="Коэффициент перед формулой"
            type="range"
            min="1"
            max="6"
            value={coefficient}
            onChange={(e) => {
              setCoefficient(+e.target.value);
              setVisible(false);
            }}
          />
        </label>
      </div>
      <div className="formula-display">
        <span>{coefficient}</span>
        {formula}
      </div>
      <p className="lab-question">
        Сколько атомов кислорода O учитывает эта запись?
      </p>
      <Prediction
        expected={expected}
        resetKey={`${formula}:${coefficient}`}
        onRun={() => setVisible(true)}
      />
      {visible && (
        <div className="atom-model" aria-label="Наглядный подсчёт атомов">
          <div className="formula-units">
            {Array.from({ length: coefficient }, (_, i) => (
              <div className="formula-unit" key={i}>
                <small>Единица {i + 1}</small>
                <div>
                  {Object.entries(single).map(([element, n]) => (
                    <span className="element-group" key={element}>
                      {Array.from({ length: Math.min(n, 12) }, (_, j) => (
                        <span
                          key={j}
                          className="atom"
                          style={{ background: colors[element] || "#b6d2a0" }}
                        >
                          {element}
                        </span>
                      ))}
                      {n > 12 && <small>ещё {n - 12}</small>}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="atom-counts">
            {Object.entries(counts).map(([element, n]) => (
              <span key={element}>
                <i style={{ background: colors[element] || "#b6d2a0" }} />
                {element}: {single[element]} × {coefficient} ={" "}
                <strong>{n}</strong>
              </span>
            ))}
          </div>
          <p className="model-caption">
            Кружки показывают количество атомов, а не пространственное строение
            вещества. Для солей запись задаёт состав формульной единицы.
          </p>
        </div>
      )}
    </section>
  );
}

function CircuitLab() {
  const [u, setU] = useState(6),
    [r, setR] = useState(12),
    [closed, setClosed] = useState(true),
    [visible, setVisible] = useState(false);
  const current = closed ? u / r : 0;
  function change(fn: () => void) {
    fn();
    setVisible(false);
  }
  return (
    <section className="learning-lab">
      <div className="lab-heading">
        <span className="activity-icon">
          <Beaker size={20} />
        </span>
        <div>
          <small>ВИРТУАЛЬНЫЙ ОПЫТ</small>
          <h3>Управляйте током в цепи</h3>
        </div>
      </div>
      <p>
        Подберите параметры источника и резистора. Как изменится ток, если
        увеличить сопротивление вдвое?
      </p>
      <div className="experiment-controls">
        <label>
          Напряжение: {u} В
          <input
            aria-label="Напряжение"
            type="range"
            min="1"
            max="12"
            value={u}
            onChange={(e) => change(() => setU(+e.target.value))}
          />
        </label>
        <label>
          Сопротивление: {r} Ом
          <input
            aria-label="Сопротивление"
            type="range"
            min="2"
            max="24"
            step="2"
            value={r}
            onChange={(e) => change(() => setR(+e.target.value))}
          />
        </label>
      </div>
      <button
        className="button quiet"
        aria-pressed={closed}
        onClick={() => change(() => setClosed(!closed))}
      >
        {closed ? "Разомкнуть цепь" : "Замкнуть цепь"}
      </button>
      <svg
        className="circuit-model"
        viewBox="0 0 420 180"
        role="img"
        aria-label={
          closed
            ? "Замкнутая цепь с источником, резистором и амперметром"
            : "Разомкнутая цепь"
        }
      >
        <path
          d="M75 75 V35 H185 M235 35 H350 V145 H75 V105"
          fill="none"
          stroke={closed && visible ? "#78ac48" : "#95a79c"}
          strokeWidth="4"
        />
        <path
          d={closed ? "M185 35 H235" : "M185 35 L230 13"}
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
        />
        <path
          d="M54 75 H96 M63 105 H87"
          stroke="currentColor"
          strokeWidth="4"
        />
        <text x="6" y="96">
          {u} В
        </text>
        <rect
          x="323"
          y="65"
          width="54"
          height="55"
          rx="5"
          fill="var(--surface)"
          stroke="currentColor"
          strokeWidth="3"
        />
        <text x="298" y="171">
          R = {r} Ом
        </text>
        <circle
          cx="202"
          cy="145"
          r="25"
          fill="var(--surface)"
          stroke="currentColor"
          strokeWidth="3"
        />
        <text x="193" y="151">
          A
        </text>
        <text x="151" y="100">
          {visible ? `${current.toFixed(2)} А` : "Прогноз?"}
        </text>
      </svg>
      <Prediction
        expected={Math.round(current * 100) / 100}
        unit="А"
        resetKey={`${u}:${r}:${closed}`}
        onRun={() => setVisible(true)}
      />
      {visible && (
        <div className="model-result">
          <strong>
            {closed
              ? `I = U / R = ${u} / ${r} ≈ ${current.toFixed(2)} А`
              : "Цепь разомкнута: I = 0 А"}
          </strong>
          <p>
            При неизменном U удвоение R уменьшает I вдвое. Измените R и
            проверьте.
          </p>
        </div>
      )}
      <p className="model-caption">
        Модель идеального источника постоянного напряжения и омического
        резистора. Округление до сотых.
      </p>
    </section>
  );
}

function MotionLab() {
  const [v, setV] = useState(3),
    [t, setT] = useState(5),
    [run, setRun] = useState(false);
  return (
    <section className="learning-lab">
      <div className="lab-heading">
        <span className="activity-icon">
          <Beaker size={20} />
        </span>
        <div>
          <small>ВИРТУАЛЬНЫЙ ОПЫТ</small>
          <h3>Предскажите путь тележки</h3>
        </div>
      </div>
      <p>
        Тележка движется равномерно. Меняйте скорость или время и сравнивайте
        результат с прогнозом.
      </p>
      <div className="experiment-controls">
        <label>
          Скорость: {v} м/с
          <input
            aria-label="Скорость"
            type="range"
            min="1"
            max="8"
            value={v}
            onChange={(e) => {
              setV(+e.target.value);
              setRun(false);
            }}
          />
        </label>
        <label>
          Время: {t} с
          <input
            aria-label="Время движения"
            type="range"
            min="1"
            max="10"
            value={t}
            onChange={(e) => {
              setT(+e.target.value);
              setRun(false);
            }}
          />
        </label>
      </div>
      <div className="motion-track">
        <span
          className={run ? "cart running" : "cart"}
          style={{ left: run ? `${((v * t) / 80) * 85}%` : "0%" }}
        >
          ▰
        </span>
        <div className="track-ticks">
          <span>0 м</span>
          <span>40 м</span>
          <span>80 м</span>
        </div>
      </div>
      <Prediction
        expected={v * t}
        unit="м"
        resetKey={`${v}:${t}`}
        onRun={() => setRun(true)}
      />
      {run && (
        <div className="motion-result">
          <svg
            viewBox="0 0 250 150"
            role="img"
            aria-label="График пути от времени при постоянной скорости"
          >
            <path d="M35 10 V120 H235" stroke="currentColor" fill="none" />
            <path
              d={`M35 120 L${35 + t * 18} ${120 - v * t * 1.2}`}
              stroke="#649443"
              strokeWidth="4"
            />
            <text x="0" y="13">
              s, м
            </text>
            <text x="200" y="145">
              t, с
            </text>
            <text x="42" y="20">
              {v * t} м за {t} с
            </text>
          </svg>
          <div>
            <strong>
              s = v × t = {v} × {t} = {v * t} м
            </strong>
            <p>
              Чем выше скорость, тем круче график. Масштаб времени анимации
              условный; расчёт использует выбранное время.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

function PythonLab() {
  const [a, setA] = useState(2),
    [b, setB] = useState(3),
    [text, setText] = useState(false),
    [visible, setVisible] = useState(false);
  const key = `${a}:${b}:${text}`;
  return (
    <section className="learning-lab">
      <div className="lab-heading">
        <span className="activity-icon">
          <Play size={20} />
        </span>
        <div>
          <small>ЛАБОРАТОРИЯ PYTHON</small>
          <h3>Одна строка — два разных результата</h3>
        </div>
      </div>
      <p>Поменяйте значения и добавьте кавычки. Предскажите вывод программы.</p>
      <div className="experiment-controls">
        <label>
          Первое значение
          <input
            aria-label="Первое значение"
            type="range"
            min="1"
            max="9"
            value={a}
            onChange={(e) => {
              setA(+e.target.value);
              setVisible(false);
            }}
          />
        </label>
        <label>
          Второе значение
          <input
            aria-label="Второе значение"
            type="range"
            min="1"
            max="9"
            value={b}
            onChange={(e) => {
              setB(+e.target.value);
              setVisible(false);
            }}
          />
        </label>
      </div>
      <button
        className="button quiet"
        aria-pressed={text}
        onClick={() => {
          setText(!text);
          setVisible(false);
        }}
      >
        {text ? "Убрать кавычки" : "Добавить кавычки"}
      </button>
      <pre className="code-output">
        {text ? `print("${a}" + "${b}")` : `print(${a} + ${b})`}
      </pre>
      <Prediction
        expected={text ? `${a}${b}` : a + b}
        resetKey={key}
        onRun={() => setVisible(true)}
      />
      {visible && (
        <div className="model-result">
          <strong>Вывод: {text ? `${a}${b}` : a + b}</strong>
          <p>
            {text
              ? "Кавычки создают строки. Знак + соединяет текст."
              : "Без кавычек это числа. Знак + складывает их."}
          </p>
        </div>
      )}
      <p className="model-caption">
        Модель вычисляет показанное выражение. Можно менять числа и кавычки.
      </p>
    </section>
  );
}
export function LearningLab({ kind }: { kind: LabKind }) {
  if (kind === "atoms") return <AtomsLab />;
  if (kind === "circuit") return <CircuitLab />;
  if (kind === "motion") return <MotionLab />;
  if (kind === "python") return <PythonLab />;
  return null;
}
