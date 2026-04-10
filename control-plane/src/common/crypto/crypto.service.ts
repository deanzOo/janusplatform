import { Injectable, Logger } from '@nestjs/common';
import {createCipheriv, createDecipheriv, randomBytes, scryptSync} from "crypto";
import {ConfigService} from "@nestjs/config";

@Injectable()
export class CryptoService {
    private readonly logger = new Logger(CryptoService.name);
    private readonly encryptionKey: string;

    constructor(private configService: ConfigService) {
        const key = configService.get<string>("ENCRYPTION_KEY");
        if (!key) {
            throw new Error('Missing ENCRYPTION_KEY environment variable');
        }
        this.encryptionKey = key;
        this.logger.log('Encryption service initialized');
    }

    encrypt(text: string): string {
        const iv = randomBytes(16);
        const salt = randomBytes(16);
        const key = scryptSync(this.encryptionKey, salt, 32);
        const cipher = createCipheriv('aes-256-gcm', key, iv);

        const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
        const tag = cipher.getAuthTag();

        this.logger.debug('Encrypted value (AES-256-GCM)');
        return Buffer.concat([salt, iv, tag, encrypted]).toString('base64');
    }

    decrypt(data: string): string {
        const buffer = Buffer.from(data, 'base64');

        const salt = buffer.subarray(0, 16);
        const iv = buffer.subarray(16, 32);
        const tag = buffer.subarray(32, 48);
        const encrypted = buffer.subarray(48);

        const key = scryptSync(this.encryptionKey, salt, 32);
        const decipher = createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);

        this.logger.debug('Decrypted value (AES-256-GCM)');
        return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    }
}
