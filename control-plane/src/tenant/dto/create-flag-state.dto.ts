import { IsString, IsNotEmpty, IsUUID, IsOptional, IsBoolean } from 'class-validator';

export class CreateFlagStateDto {
    @IsString()
    @IsNotEmpty()
    @IsUUID()
    flagMetaId: string;

    @IsString()
    @IsNotEmpty()
    value: string;

    @IsOptional()
    @IsBoolean()
    enabled?: boolean;
}
