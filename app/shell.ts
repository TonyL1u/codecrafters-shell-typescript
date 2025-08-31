import { createInterface, type Interface } from 'readline';

const EXIT_COMMANDS = ['exit 0'];

export class Shell {
	#rl = createInterface({
		input: process.stdin,
		output: process.stdout
	});
	#commands: Record<string, (...args: string[]) => any> = {
		echo: this.#echo,
		type: this.#type,
		exit: this.#exit
	};

	start() {
		this.#rl.question('$ ', (answer) => {
			if (EXIT_COMMANDS.includes(answer)) {
				this.#rl.close();

				process.exit(0);
			}

			const [command, ...args] = answer.split(' ');
			const executor = this.#commands[command];
			if (!executor) {
				console.log(`${answer}: command not found`);
			} else {
				executor.call(this, ...args);
			}

			this.start();
		});
	}

	get #validCommands() {
		return Object.keys(this.#commands);
	}

	#echo(...args: string[]) {
		console.log(args.join(' '));
	}

	#type(...args: string[]) {
		const command = args.join(' ');
		if (this.#validCommands.includes(command)) {
			console.log(`${command} is a shell builtin`);
		} else {
			console.log(`${command}: not found`);
		}
	}

	#exit() {
		this.#rl.close();

		process.exit(0);
	}
}
