import { createInterface, type Interface } from 'readline';

const VALID_COMMANDS: string[] = [];

const EXIT_COMMANDS = ['exit 0'];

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
			if (EXIT_COMMANDS.includes(answer)) {
				this.#rl.close();

				process.exit(0);
			}

			if (!VALID_COMMANDS.includes(answer)) {
				console.log(`${answer}: command not found`);
			}

			this.#question();
		});
	}
}
