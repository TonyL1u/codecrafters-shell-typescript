import { createInterface, type Interface } from 'readline';

import { echo } from './commands';

enum ShellCommand {
	ECHO = 'echo'
}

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

			const [command, ...args] = answer.split(' ');

			switch (command) {
				case ShellCommand.ECHO:
					echo(args.join(' '));
					break;
				default:
					console.log(`${answer}: command not found`);
			}

			this.#question();
		});
	}
}
