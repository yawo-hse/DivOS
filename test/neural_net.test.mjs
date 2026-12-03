// Тесты нейронной сети (neuralNet.js).
// Проверяет: структуру, прямой проход, обучение снижает loss,
// сериализация/десериализация, XOR.
import { NeuralNet } from '../js/neuralNet.js';

let ok = 0, bad = 0;
function expect(cond, msg) {
  if (cond) { ok++; }
  else { bad++; console.error(`  FAIL: ${msg}`); }
}

// 1. Сеть создаётся с правильными размерами.
const nn = new NeuralNet(2, 4, 1, 0.5);
expect(nn.inputSize === 2, 'inputSize должен быть 2');
expect(nn.hiddenSize === 4, 'hiddenSize должен быть 4');
expect(nn.outputSize === 1, 'outputSize должен быть 1');

// 2. Прямой проход возвращает массив правильной длины.
const out = nn.predict([0.5, 0.5]);
expect(out instanceof Float32Array, 'predict должен вернуть Float32Array');
expect(out.length === 1, 'outputSize должен быть 1');

// 3. Выход сети в диапазоне (0,1) — сигмоида.
for (let i = 0; i < 10; i++) {
  const o = nn.predict([Math.random(), Math.random()]);
  expect(o[0] > 0 && o[0] < 1, `выход ${o[0]} вне (0,1)`);
}

// 4. Обучение снижает loss (XOR).
const xorInputs = [[0, 0], [0, 1], [1, 0], [1, 1]];
const xorTargets = [[0], [1], [1], [0]];
const nn2 = new NeuralNet(2, 8, 1, 0.5);
const lossBefore = nn2.train(xorInputs, xorTargets, 1); // 1 эпоха
const lossAfter = nn2.train(xorInputs, xorTargets, 2000); // ещё 2000
expect(lossAfter < lossBefore, `loss не уменьшился: ${lossBefore} → ${lossAfter}`);
expect(lossAfter < 0.05, `loss слишком велик после 2001 эпохи: ${lossAfter}`);

// 5. Сеть может выучить XOR.
const pred00 = nn2.predict([0, 0])[0];
const pred01 = nn2.predict([0, 1])[0];
const pred10 = nn2.predict([1, 0])[0];
const pred11 = nn2.predict([1, 1])[0];
expect(pred00 < 0.25, `XOR(0,0)=${pred00} должен быть близко к 0`);
expect(pred01 > 0.75, `XOR(0,1)=${pred01} должен быть близко к 1`);
expect(pred10 > 0.75, `XOR(1,0)=${pred10} должен быть близко к 1`);
expect(pred11 < 0.25, `XOR(1,1)=${pred11} должен быть близко к 0`);

// 6. Сериализация и десериализация сохраняют предсказания.
const json = nn2.serialize();
const nn3 = NeuralNet.deserialize(json);
const origPred = nn2.predict([1, 0]);
const loadedPred = nn3.predict([1, 0]);
expect(Math.abs(origPred[0] - loadedPred[0]) < 1e-6, `deserialize изменил предсказание: ${origPred[0]} vs ${loadedPred[0]}`);

// 7. trainStep возвращает loss (MSE > 0).
const nn4 = new NeuralNet(3, 5, 2, 0.1);
const stepLoss = nn4.trainStep([0.1, 0.2, 0.3], [0.9, 0.1]);
expect(stepLoss > 0, `trainStep loss должен быть > 0: ${stepLoss}`);

// 8. lossHistory растёт с каждым trainStep.
expect(nn4.lossHistory.length === 1, `lossHistory должен иметь 1 запись: ${nn4.lossHistory.length}`);
nn4.trainStep([0.4, 0.5, 0.6], [0.1, 0.9]);
expect(nn4.lossHistory.length === 2, `lossHistory должен иметь 2 записи: ${nn4.lossHistory.length}`);

if (bad === 0) {
  console.log(`  OK  neuralNet: ${ok} проверок, XOR выучен (loss < 0.1)`);
  console.log('ТЕСТЫ НЕЙРОННОЙ СЕТИ ПРОЙДЕНЫ ✔');
  process.exit(0);
} else {
  console.error(`  FAIL: ${bad} ошибок из ${ok + bad} проверок`);
  process.exit(1);
}
