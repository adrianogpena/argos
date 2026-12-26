-- Aparelho restrito a uma área: escopo mcp que só alcança as ferramentas de leitura da área (o CHECK de scope não muda)
ALTER TABLE devices ADD COLUMN area TEXT CHECK (area IN ('reading'));
