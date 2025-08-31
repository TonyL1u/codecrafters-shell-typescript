import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createInterface } from 'node:readline';

import 'reflect-metadata';

const COMMAND_META_KEY = 'custom:shell_commands';

const Command: MethodDecorator = (target, propertyKey, descriptor) => {
	const commands = Reflect.getMetadata(COMMAND_META_KEY, target) || {};
	commands[propertyKey] = descriptor.value;
	Reflect.defineMetadata(COMMAND_META_KEY, commands, target);
};

export class Shell {
	#rl = createInterface({
		input: process.stdin,
		output: process.stdout
	});
	#cwd = process.env.PWD!;

	start() {
		this.#rl.question('$ ', (answer) => {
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

	get #commands() {
		return Reflect.getMetadata(COMMAND_META_KEY, this) as Record<
			string,
			(...args: string[]) => any
		>;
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

	@Command
	private echo(...args: string[]) {
		console.log(args.join(' '));
	}

	@Command
	private type(...args: string[]) {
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

	@Command
	private exit() {
		this.#rl.close();

		process.exit(0);
	}

	@Command
	private pwd() {
		console.log(this.#cwd);
	}

	@Command
	private cd(...args: string[]) {
		const target = args.join(' ');
		if (target === '~') {
			this.#cwd = os.homedir();

			return;
		} else if (path.isAbsolute(target)) {
			if (fs.existsSync(target)) {
				this.#cwd = target;

				return;
			}
		} else {
			const realTarget = path.resolve(this.#cwd, target);
			if (fs.existsSync(realTarget)) {
				this.#cwd = realTarget;

				return;
			}
		}

		console.log(`cd: ${target}: No such file or directory`);
	}
}
