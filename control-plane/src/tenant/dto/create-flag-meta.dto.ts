import { IsString, IsNotEmpty, IsIn, IsOptional, MaxLength, Matches } from 'class-validator';

export class CreateFlagMetaDto {
    @IsString()
    @IsNotEmpty()
    @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, { message: 'key must be kebab-case (e.g. "my-flag-name")' })
    key: string;

    @IsString()
    @IsIn(['BOOLEAN', 'STRING', 'NUMBER', 'JSON'])
    type: string;

    @IsOptional()
    @IsString()
    @MaxLength(500)
    description?: string;
}
