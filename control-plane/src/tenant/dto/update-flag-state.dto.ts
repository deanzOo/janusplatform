import { IsString, IsOptional, IsBoolean, ValidateIf } from 'class-validator';

export class UpdateFlagStateDto {
    @IsOptional()
    @IsString()
    value?: string;

    @IsOptional()
    @IsBoolean()
    enabled?: boolean;

    @ValidateIf(o => o.value === undefined && o.enabled === undefined)
    @IsString({ message: 'At least one of "value" or "enabled" must be provided' })
    _atLeastOne?: string;
}
