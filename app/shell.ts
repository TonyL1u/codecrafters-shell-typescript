import { ChildProcess, exec, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createInterface } from 'node:readline';
import { Duplex } from 'node:stream';

import { COMMAND_META_KEY, Command, Redirect, Stream } from './decorators';
import {
	getInternalExecutable,
	findLongestCommonPrefix,
	resolveArgs
} from './utils';

export class Shell {
	#rl = createInterface({
		input: process.stdin,
		output: process.stdout,
		completer: (line: string) => {
			if (!line) return [];
			this.#tabPressedCount++;

			const executables = (process.env.PATH?.split(':') || [])
				.map((dir) => {
					if (fs.existsSync(dir)) return fs.readdirSync(dir);

					return [];
				})
				.flat();
			const hits = [
				...new Set([...executables, ...Object.keys(this.#commands)])
			].filter((cmd) => cmd.startsWith(line));

			if (hits.length > 1) {
				const nextCompletion = findLongestCommonPrefix(hits);
				if (line === nextCompletion) {
					if (this.#tabPressedCount === 1) {
						process.stdout.write('\x07');
						return [[], line] as const;
					}

					if (this.#tabPressedCount === 2) {
						this.#tabPressedCount = 0;
						console.log('\n' + hits.sort().join('  '));
						process.stdout.write(`$ ${line}`);
						return [[], line] as const;
					}
				}

				this.#tabPressedCount = 0;
				return [[nextCompletion], line] as const;
			} else {
				this.#tabPressedCount = 0;

				if (hits.length === 0) {
					process.stdout.write('\x07');
					return [[], line] as const;
				}

				if (hits.length === 1) return [[`${hits[0]} `], line] as const;
			}
		}
	});
	#cwd = process.env.PWD!;
	#tabPressedCount = 0;
	#historyCommands: string[] = [];
	#previousAppendHistoryIndex = 0;

	constructor() {
		if (process.env.HISTFILE) {
			this.#historyCommands.push(
				...fs
					.readFileSync(process.env.HISTFILE, 'utf-8')
					.trim()
					.split('\n')
					.filter(Boolean)
			);
		}
	}

	start() {
		this.#rl.question('$ ', (answer) => {
			if (answer === '') {
				this.start();

				return;
			}

			this.#historyCommands.push(answer);

			const commands = answer.split('|');
			if (commands.length === 1) {
				this.#handleSingleCommand(answer);
			} else {
				this.#handlePipelineCommand(commands);
			}
		});
	}

	get #commands() {
		return Reflect.getMetadata(COMMAND_META_KEY, this) as Record<
			string,
			(...args: unknown[]) => any
		>;
	}

	#handleSingleCommand(answer: string) {
		const [command, ...args] = answer.split(' ');
		const executor = this.#commands[command];
		if (!executor) {
			if (getInternalExecutable(answer)) {
				exec(answer, { encoding: 'utf-8' }, (_, stdout, stderr) => {
					stdout && console.log(stdout.trimEnd());
					stderr && console.log(stderr.trimEnd());
					this.start();
				});
			} else {
				console.log(`${answer}: command not found`);
				this.start();
			}
		} else {
			const input = resolveArgs(args.join(' '));
			const result = executor.call(this, input);
			if (typeof result === 'string') {
				console.log(result);
			} else if (typeof result?.call === 'function') {
				result.call(input);
			}
			this.start();
		}
	}

	#handlePipelineCommand(commands: string[]) {
		let previous!: Duplex | ChildProcess;
		for (let i = 0; i < commands.length; i++) {
			const [cmd, ...args] = resolveArgs(commands[i].trim()).split(' ');
			let current!: Duplex | ChildProcess;
			const executor = this.#commands[cmd];
			if (!executor) {
				current = spawn(cmd, args, {
					stdio: ['pipe', 'pipe', 'pipe']
				}) as ChildProcess;
			} else {
				const input = args.join(' ');
				const result = executor.call(this, input);
				if (typeof result === 'string') {
					console.log(result);
					continue;
				} else if (typeof result?.stream === 'function') {
					current = result.stream(this) as Duplex;
					if (i === 0) {
						current.write(input);
						current.end();
					}
				}
			}

			if (i > 0) {
				if (previous instanceof ChildProcess) {
					if (current instanceof ChildProcess) {
						previous.stdout?.pipe(current.stdin!);
					} else {
						previous.stdout?.pipe(current);
					}
				} else {
					if (current instanceof ChildProcess) {
						previous.pipe(current.stdin!);
					} else {
						previous.pipe(current);
					}
				}
			}

			previous = current;
		}

		if (previous instanceof ChildProcess) {
			previous.stdout?.pipe(process.stdout);
		} else {
			previous.pipe(process.stdout);
		}

		previous.on('exit', () => {
			this.start();
		});
		previous.on('finish', () => {
			this.start();
		});
	}

	@Command
	@Stream()
	@Redirect
	private echo(input?: string) {
		return input;
	}

	@Command
	@Stream()
	@Redirect
	private type(input?: string) {
		if (!input) return;

		const isBuiltin = Object.keys(this.#commands).includes(input);
		const isExecutable = getInternalExecutable(input);

		if (isBuiltin) {
			return `${input} is a shell builtin`;
		} else if (isExecutable) {
			return `${input} is ${isExecutable}/${input}`;
		} else {
			return `${input}: not found`;
		}
	}

	@Command
	private exit() {
		this.#rl.close();
		if (process.env.HISTFILE) {
			fs.writeFileSync(
				process.env.HISTFILE,
				this.#historyCommands.join('\n') + '\n'
			);
		}

		process.exit(0);
	}

	@Command
	@Redirect
	private pwd() {
		return this.#cwd;
	}

	@Command
	@Redirect
	private cd(input?: string) {
		if (input === '~' || !input) {
			this.#cwd = os.homedir();

			return;
		} else if (path.isAbsolute(input)) {
			if (fs.existsSync(input)) {
				this.#cwd = input;

				return;
			}
		} else {
			const realTarget = path.resolve(this.#cwd, input);
			if (fs.existsSync(realTarget)) {
				this.#cwd = realTarget;

				return;
			}
		}

		throw `cd: ${input}: No such file or directory`;
	}

	@Command
	private history(input?: string) {
		let allHistory = this.#historyCommands.map((cmd, index) => {
			return `\t${index + 1} ${cmd}`;
		});

		if (input) {
			const args = input.split(' ');
			if (args.length === 1) {
				const [limit] = args;

				allHistory = allHistory.slice(
					this.#historyCommands.length - +limit
				);
			} else {
				const [flag, file] = args;
				switch (flag) {
					case '-r':
						this.#historyCommands.push(
							...fs
								.readFileSync(file, 'utf-8')
								.trim()
								.split('\n')
								.filter(Boolean)
						);
						return;
					case '-w':
						fs.writeFileSync(
							file,
							this.#historyCommands.join('\n') + '\n'
						);
						return;
					case '-a':
						fs.appendFileSync(
							file,
							this.#historyCommands
								.slice(this.#previousAppendHistoryIndex)
								.join('\n') + '\n'
						);
						this.#previousAppendHistoryIndex =
							this.#historyCommands.length;
						return;
				}
			}
		}

		return allHistory.join('\n');
	}
}
