// =============================================================
// DivOS — простая нейронная сеть для обучения анимаций персонажей.
// Чистый JS (без Three.js, без DOM) — тестируется в Node.
// Однослойный перцептрон (MLP): input → hidden → output.
// Обучение: градиентный спуск с обратным распространением.
//
// Назначение: в режиме разработчика игрок может «обучить» сеть
// на ключевых кадрах анимации (idle, walk, attack), и сеть
// научится интерполировать плавные переходы между позами.
// Сеть хранится в памяти браузера (Weights как Float32Array).
// =============================================================

/** Простая нейронная сеть: MLP с одним скрытым слоем. */
export class NeuralNet {
  /**
   * @param {number} inputSize
   * @param {number} hiddenSize
   * @param {number} outputSize
   * @param {number} learningRate
   */
  constructor(inputSize, hiddenSize, outputSize, learningRate = 0.1) {
    this.inputSize = inputSize;
    this.hiddenSize = hiddenSize;
    this.outputSize = outputSize;
    this.lr = learningRate;
    this.lossHistory = [];

    // Веса: hidden (inputSize × hiddenSize), output (hiddenSize × outputSize)
    this.wHidden = this._randomMatrix(inputSize, hiddenSize);
    this.bHidden = new Float32Array(hiddenSize);
    this.wOutput = this._randomMatrix(hiddenSize, outputSize);
    this.bOutput = new Float32Array(outputSize);
  }

  _randomMatrix(rows, cols) {
    const m = new Float32Array(rows * cols);
    const scale = Math.sqrt(2.0 / rows);
    for (let i = 0; i < m.length; i++) m[i] = (Math.random() * 2 - 1) * scale;
    return m;
  }

  /** Сигмоида. */
  _sigmoid(x) { return 1 / (1 + Math.exp(-x)); }

  /** Производная сигмоиды по уже вычисленному значению. */
  _sigmoidDeriv(y) { return y * (1 - y); }

  /**
   * Прямой проход: input → hidden → output.
   * @param {number[]} input
   * @returns {Float32Array} выход сети (outputSize)
   */
  predict(input) {
    const h = this._forwardLayer(input, this.wHidden, this.bHidden, this.inputSize, this.hiddenSize);
    const o = this._forwardLayer(h, this.wOutput, this.bOutput, this.hiddenSize, this.outputSize);
    return o;
  }

  _forwardLayer(input, weights, bias, inSize, outSize) {
    const out = new Float32Array(outSize);
    for (let j = 0; j < outSize; j++) {
      let sum = bias[j];
      for (let i = 0; i < inSize; i++) {
        sum += input[i] * weights[i * outSize + j];
      }
      out[j] = this._sigmoid(sum);
    }
    return out;
  }

  /**
   * Обучает сеть на одном примере (online learning).
   * @param {number[]} input
   * @param {number[]} target
   * @returns {number} loss (MSE) до обновления весов
   */
  trainStep(input, target) {
    // Forward pass с сохранением промежуточных значений
    const hidden = this._forwardLayer(input, this.wHidden, this.bHidden, this.inputSize, this.hiddenSize);
    const output = this._forwardLayer(hidden, this.wOutput, this.bOutput, this.hiddenSize, this.outputSize);

    // Loss (MSE)
    let loss = 0;
    for (let j = 0; j < this.outputSize; j++) {
      const err = output[j] - target[j];
      loss += err * err;
    }
    loss /= this.outputSize;

    // Backprop: output layer
    const outDelta = new Float32Array(this.outputSize);
    for (let j = 0; j < this.outputSize; j++) {
      const err = target[j] - output[j];
      outDelta[j] = err * this._sigmoidDeriv(output[j]);
    }

    // Backprop: hidden layer
    const hiddenDelta = new Float32Array(this.hiddenSize);
    for (let i = 0; i < this.hiddenSize; i++) {
      let sum = 0;
      for (let j = 0; j < this.outputSize; j++) {
        sum += outDelta[j] * this.wOutput[i * this.outputSize + j];
      }
      hiddenDelta[i] = sum * this._sigmoidDeriv(hidden[i]);
    }

    // Update weights: output layer
    for (let i = 0; i < this.hiddenSize; i++) {
      for (let j = 0; j < this.outputSize; j++) {
        this.wOutput[i * this.outputSize + j] += this.lr * outDelta[j] * hidden[i];
      }
    }
    for (let j = 0; j < this.outputSize; j++) {
      this.bOutput[j] += this.lr * outDelta[j];
    }

    // Update weights: hidden layer
    for (let i = 0; i < this.inputSize; i++) {
      for (let j = 0; j < this.hiddenSize; j++) {
        this.wHidden[i * this.hiddenSize + j] += this.lr * hiddenDelta[j] * input[i];
      }
    }
    for (let j = 0; j < this.hiddenSize; j++) {
      this.bHidden[j] += this.lr * hiddenDelta[j];
    }

    this.lossHistory.push(loss);
    return loss;
  }

  /**
   * Обучает сеть на наборе данных в течение epochs эпох.
   * @param {number[][]} inputs
   * @param {number[][]} targets
   * @param {number} epochs
   * @returns {number} средний loss последней эпохи
   */
  train(inputs, targets, epochs = 100) {
    if (inputs.length !== targets.length) throw new Error('inputs и targets разной длины');
    let lastLoss = 0;
    for (let epoch = 0; epoch < epochs; epoch++) {
      let epochLoss = 0;
      for (let i = 0; i < inputs.length; i++) {
        epochLoss += this.trainStep(inputs[i], targets[i]);
      }
      lastLoss = epochLoss / inputs.length;
    }
    return lastLoss;
  }

  /** Сохраняет веса в JSON-строку. */
  serialize() {
    return JSON.stringify({
      inputSize: this.inputSize,
      hiddenSize: this.hiddenSize,
      outputSize: this.outputSize,
      lr: this.lr,
      wHidden: Array.from(this.wHidden),
      bHidden: Array.from(this.bHidden),
      wOutput: Array.from(this.wOutput),
      bOutput: Array.from(this.bOutput),
    });
  }

  /** Загружает веса из JSON-строки. */
  static deserialize(json) {
    const d = JSON.parse(json);
    const nn = new NeuralNet(d.inputSize, d.hiddenSize, d.outputSize, d.lr);
    nn.wHidden = new Float32Array(d.wHidden);
    nn.bHidden = new Float32Array(d.bHidden);
    nn.wOutput = new Float32Array(d.wOutput);
    nn.bOutput = new Float32Array(d.bOutput);
    return nn;
  }
}
