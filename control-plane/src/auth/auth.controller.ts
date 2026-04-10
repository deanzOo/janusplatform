import { Controller, Post, Body, Logger } from '@nestjs/common';
import { AuthService } from './auth.service';
import { TokenRequestDto } from './dto/token-request.dto';
import { Public } from './decorators/public.decorator';

@Controller('auth')
export class AuthController {
    private readonly logger = new Logger(AuthController.name);

    constructor(private readonly authService: AuthService) {}

    @Public()
    @Post('token')
    async getToken(@Body() dto: TokenRequestDto) {
        this.logger.log('POST /auth/token — exchanging API key for JWT');
        const tenant = await this.authService.validateApiKey(dto.apiKey);
        return this.authService.issueToken(tenant.id);
    }
}
