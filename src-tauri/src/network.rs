use crate::analytics::SplitMix64;

const HIDDEN: usize = 16;
const BATCH_SIZE: usize = 64;
const LEARNING_RATE: f64 = 0.005;
const ADAM_BETA1: f64 = 0.9;
const ADAM_BETA2: f64 = 0.999;
const ADAM_EPSILON: f64 = 1e-8;
const WEIGHT_DECAY: f64 = 1e-4;

pub struct Sample<const N: usize> {
    pub features: [f64; N],
    pub label: f64,
}

struct Layout {
    w1: usize,
    b1: usize,
    w2: usize,
    b2: usize,
    w3: usize,
    b3: usize,
    size: usize,
}

impl Layout {
    fn for_inputs(inputs: usize) -> Self {
        let w1 = 0;
        let b1 = w1 + HIDDEN * inputs;
        let w2 = b1 + HIDDEN;
        let b2 = w2 + HIDDEN * HIDDEN;
        let w3 = b2 + HIDDEN;
        let b3 = w3 + HIDDEN;
        Layout { w1, b1, w2, b2, w3, b3, size: b3 + 1 }
    }
}

struct Activations {
    first: [f64; HIDDEN],
    second: [f64; HIDDEN],
    probability: f64,
}

pub struct Network<const N: usize> {
    params: Vec<f64>,
}

fn sigmoid(value: f64) -> f64 {
    1.0 / (1.0 + (-value).exp())
}

fn xavier_bound(fan_in: usize, fan_out: usize) -> f64 {
    (6.0 / (fan_in + fan_out) as f64).sqrt()
}

impl<const N: usize> Network<N> {
    fn initialized(random: &mut SplitMix64) -> Self {
        let layout = Layout::for_inputs(N);
        let mut params = vec![0.0; layout.size];
        let mut fill = |start: usize, count: usize, bound: f64| {
            for value in &mut params[start..start + count] {
                *value = (random.next_unit() * 2.0 - 1.0) * bound;
            }
        };
        fill(layout.w1, HIDDEN * N, xavier_bound(N, HIDDEN));
        fill(layout.w2, HIDDEN * HIDDEN, xavier_bound(HIDDEN, HIDDEN));
        fill(layout.w3, HIDDEN, xavier_bound(HIDDEN, 1));
        Network { params }
    }

    fn activate(&self, features: &[f64; N]) -> Activations {
        let layout = Layout::for_inputs(N);
        let params = &self.params;
        let mut first = [0.0; HIDDEN];
        for (unit, output) in first.iter_mut().enumerate() {
            let weights = &params[layout.w1 + unit * N..layout.w1 + (unit + 1) * N];
            let sum: f64 = weights.iter().zip(features).map(|(weight, input)| weight * input).sum();
            *output = (sum + params[layout.b1 + unit]).tanh();
        }
        let mut second = [0.0; HIDDEN];
        for (unit, output) in second.iter_mut().enumerate() {
            let weights = &params[layout.w2 + unit * HIDDEN..layout.w2 + (unit + 1) * HIDDEN];
            let sum: f64 = weights.iter().zip(&first).map(|(weight, input)| weight * input).sum();
            *output = (sum + params[layout.b2 + unit]).tanh();
        }
        let logit: f64 =
            params[layout.w3..layout.w3 + HIDDEN].iter().zip(&second).map(|(weight, input)| weight * input).sum::<f64>()
                + params[layout.b3];
        Activations { first, second, probability: sigmoid(logit) }
    }

    pub fn predict(&self, features: &[f64; N]) -> f64 {
        self.activate(features).probability
    }

    fn accumulate_gradient(&self, sample: &Sample<N>, gradient: &mut [f64]) {
        let layout = Layout::for_inputs(N);
        let params = &self.params;
        let activations = self.activate(&sample.features);
        let output_error = activations.probability - sample.label;
        gradient[layout.b3] += output_error;
        let mut second_error = [0.0; HIDDEN];
        for unit in 0..HIDDEN {
            gradient[layout.w3 + unit] += output_error * activations.second[unit];
            second_error[unit] =
                output_error * params[layout.w3 + unit] * (1.0 - activations.second[unit].powi(2));
        }
        let mut first_back = [0.0; HIDDEN];
        for unit in 0..HIDDEN {
            gradient[layout.b2 + unit] += second_error[unit];
            for input in 0..HIDDEN {
                let index = layout.w2 + unit * HIDDEN + input;
                gradient[index] += second_error[unit] * activations.first[input];
                first_back[input] += second_error[unit] * params[index];
            }
        }
        for unit in 0..HIDDEN {
            let error = first_back[unit] * (1.0 - activations.first[unit].powi(2));
            gradient[layout.b1 + unit] += error;
            for input in 0..N {
                gradient[layout.w1 + unit * N + input] += error * sample.features[input];
            }
        }
    }

    pub fn train(samples: &[Sample<N>], epochs: usize, seed: u64) -> Self {
        let mut random = SplitMix64(seed);
        let mut network = Self::initialized(&mut random);
        let size = network.params.len();
        let mut first_moment = vec![0.0; size];
        let mut second_moment = vec![0.0; size];
        let mut order: Vec<usize> = (0..samples.len()).collect();
        let mut step = 0;
        for _ in 0..epochs {
            for index in (1..order.len()).rev() {
                order.swap(index, random.next_index(index + 1));
            }
            for batch in order.chunks(BATCH_SIZE) {
                let mut gradient = vec![0.0; size];
                for &sample in batch {
                    network.accumulate_gradient(&samples[sample], &mut gradient);
                }
                step += 1;
                let first_correction = 1.0 - ADAM_BETA1.powi(step);
                let second_correction = 1.0 - ADAM_BETA2.powi(step);
                for index in 0..size {
                    let slope = gradient[index] / batch.len() as f64 + WEIGHT_DECAY * network.params[index];
                    first_moment[index] = ADAM_BETA1 * first_moment[index] + (1.0 - ADAM_BETA1) * slope;
                    second_moment[index] = ADAM_BETA2 * second_moment[index] + (1.0 - ADAM_BETA2) * slope * slope;
                    let corrected_first = first_moment[index] / first_correction;
                    let corrected_second = second_moment[index] / second_correction;
                    network.params[index] -= LEARNING_RATE * corrected_first / (corrected_second.sqrt() + ADAM_EPSILON);
                }
            }
        }
        network
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEST_SAMPLES: usize = 2000;
    const TEST_EPOCHS: usize = 30;
    const TEST_SEED: u64 = 7;
    const REQUIRED_ACCURACY: f64 = 0.95;

    #[test]
    fn should_learn_a_nonlinear_rule_when_trained_on_it() {
        let mut random = SplitMix64(TEST_SEED);
        let samples: Vec<Sample<2>> = (0..TEST_SAMPLES)
            .map(|_| {
                let features = [random.next_unit() * 2.0 - 1.0, random.next_unit() * 2.0 - 1.0];
                let label = if features[0] * features[1] > 0.0 { 1.0 } else { 0.0 };
                Sample { features, label }
            })
            .collect();
        let network = Network::train(&samples, TEST_EPOCHS, TEST_SEED);
        let correct = samples
            .iter()
            .filter(|sample| (network.predict(&sample.features) > 0.5) == (sample.label > 0.5))
            .count();
        assert!(correct as f64 / samples.len() as f64 > REQUIRED_ACCURACY);
    }
}
