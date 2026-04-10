import { IsString, IsNotEmpty, MaxLength } from 'class-validator';

export class CreateEnvironmentDto {
    @IsString()
    @IsNotEmpty()
    @MaxLength(100)
    name: string;
}
