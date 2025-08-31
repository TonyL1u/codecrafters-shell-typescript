import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createInterface } from 'node:readline';

const EXIT_COMMANDS = ['exit 0'];

export class Shell {
	#rl = createInterface({
		input: process.stdin,
		output: process.stdout
	});
	#commands: Record<string, (...args: string[]) => any> = {
		echo: this.#echo,
		type: this.#type,
		exit: this.#exit,
		pwd: this.#pwd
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
				const isExecutable = this.#getInternalExecutable(command);

				if (isExecutable) {
					const result = execSync(answer, { encoding: 'utf-8' });
					console.log(result.trim());
				} else {
					console.log(`${answer}: command not found`);
				}
			} else {
				executor.call(this, ...args);
			}

			this.start();
		});
	}

	#getInternalExecutable(command: string) {
		return (process.env.PATH?.split(':') || []).find((dir) => {
			const bin = path.resolve(dir, command);
			let canExecute = true;
			try {
				fs.accessSync(bin, fs.constants.X_OK);
			} catch (error) {
				canExecute = false;
			}

			return canExecute && fs.existsSync(bin);
		});
	}

	#echo(...args: string[]) {
		console.log(args.join(' '));
	}

	#type(...args: string[]) {
		const command = args.join(' ');
		const isBuiltin = Object.keys(this.#commands).includes(command);
		const isExecutable = this.#getInternalExecutable(command);

		if (isBuiltin) {
			console.log(`${command} is a shell builtin`);
		} else if (isExecutable) {
			console.log(`${command} is ${isExecutable}/${command}`);
		} else {
			console.log(`${command}: not found`);
		}
	}

	#exit() {
		this.#rl.close();

		process.exit(0);
	}

	#pwd() {
		console.log(process.env.PWD);
	}
}
