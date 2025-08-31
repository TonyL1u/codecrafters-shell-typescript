import { createInterface, type Interface } from 'readline';

export class Shell {
	#rl: Interface;

	constructor() {
		this.#rl = createInterface({
			input: process.stdin,
			output: process.stdout
		});
	}

	start() {
		this.#question();
	}

	#question() {
		this.#rl.question('$ ', (answer) => {
			console.log(`${answer}: command not found`);

			this.#question();
		});
	}
}
